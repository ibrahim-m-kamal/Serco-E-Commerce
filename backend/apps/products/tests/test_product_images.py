"""Phase 4 tests: API-035..037 Product Image Upload, Security, Primary Invariant & Deletion."""
from __future__ import annotations

import io
from decimal import Decimal

import pytest
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone
from PIL import Image
from rest_framework.test import APIClient

from apps.accounts import auth_services
from apps.accounts.models import Account, AccountRole, AccountStatus, AuditLog
from apps.localization.models import CategoryTranslation, Language, ProductTranslation
from apps.products.models import Category, Product, ProductImage


def _make_image_bytes(fmt: str = "PNG", size: tuple[int, int] = (20, 20)) -> bytes:
    buf = io.BytesIO()
    mode = "RGB" if fmt == "JPEG" else "RGBA"
    img = Image.new(mode, size, color=(200, 50, 50))
    img.save(buf, format=fmt)
    return buf.getvalue()


def _auth_admin() -> APIClient:
    acc = Account.objects.create_user(
        email="imgadmin@toolhub.test",
        password="StrongPassword123!",
        role=AccountRole.ADMIN,
        status=AccountStatus.ACTIVE,
        is_staff=True,
        password_changed_at=timezone.now(),
    )
    res = auth_services.sign_in(email=acc.email, password="StrongPassword123!")
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.access_token}")
    return client


def _seed_product(sku: str = "HAZET-600N/10") -> Product:
    Language.objects.get_or_create(
        code="ar", defaults={"name": "العربية", "is_default": True, "is_active": True}
    )
    Language.objects.get_or_create(
        code="en", defaults={"name": "English", "is_default": False, "is_active": True}
    )
    cat = Category.objects.create(is_active=True)
    CategoryTranslation.objects.create(category=cat, language_id="ar", name="مفاتيح")
    prod = Product.objects.create(sku=sku, category=cat, price=Decimal("100.00"), currency="EGP")
    ProductTranslation.objects.create(product=prod, language_id="ar", name="مفتاح")
    return prod


@pytest.mark.django_db
class TestProductImagesAPI:
    def test_upload_allowed_formats_and_security_rejections(self, settings, tmp_path):
        settings.MEDIA_ROOT = tmp_path
        prod = _seed_product("HAZET-600N/10")
        admin = _auth_admin()

        # Non-multipart JSON -> 415 UNSUPPORTED_MEDIA_TYPE
        r_json = admin.post(f"/api/v1/products/{prod.sku}/images/", {"is_primary": True}, format="json")
        assert r_json.status_code == 415

        # Disallowed extension -> 400 IMAGE_INVALID
        bad_ext = SimpleUploadedFile("evil.svg", b"<svg></svg>", content_type="image/jpeg")
        r_ext = admin.post(f"/api/v1/products/{prod.sku}/images/", {"image": bad_ext}, format="multipart")
        assert r_ext.status_code == 400
        assert r_ext.json()["error"]["code"] == "IMAGE_INVALID"

        # Spoofed MIME -> 400 IMAGE_INVALID
        bad_mime = SimpleUploadedFile("pic.jpg", _make_image_bytes("JPEG"), content_type="text/plain")
        r_mime = admin.post(f"/api/v1/products/{prod.sku}/images/", {"image": bad_mime}, format="multipart")
        assert r_mime.status_code == 400
        assert r_mime.json()["error"]["code"] == "IMAGE_INVALID"

        # Invalid/corrupted bytes with valid ext & MIME -> 400 IMAGE_INVALID
        bad_bytes = SimpleUploadedFile("corrupt.jpg", b"not-a-real-jpeg", content_type="image/jpeg")
        r_corrupt = admin.post(f"/api/v1/products/{prod.sku}/images/", {"image": bad_bytes}, format="multipart")
        assert r_corrupt.status_code == 400
        assert r_corrupt.json()["error"]["code"] == "IMAGE_INVALID"

        # Oversized (> 5 MB) -> 400 IMAGE_INVALID
        oversized = SimpleUploadedFile("big.jpg", b"x" * (5 * 1024 * 1024 + 10), content_type="image/jpeg")
        r_big = admin.post(f"/api/v1/products/{prod.sku}/images/", {"image": oversized}, format="multipart")
        assert r_big.status_code == 400
        assert r_big.json()["error"]["code"] == "IMAGE_INVALID"

        # Valid JPEG, PNG, WEBP uploads with safe generated filenames
        for fname, fmt, mime in [
            ("../../escape.jpg", "JPEG", "image/jpeg"),
            ("photo.png", "PNG", "image/png"),
            ("photo.webp", "WEBP", "image/webp"),
        ]:
            f = SimpleUploadedFile(fname, _make_image_bytes(fmt), content_type=mime)
            r_ok = admin.post(
                f"/api/v1/products/{prod.sku}/images/",
                {"image": f, "alt_text": f"Alt {fmt}"},
                format="multipart",
            )
            assert r_ok.status_code == 201
            body = r_ok.json()
            assert "escape" not in body["url"]
            assert body["alt_text"] == f"Alt {fmt}"

        assert ProductImage.objects.filter(product=prod).count() == 3
        assert AuditLog.objects.filter(action="PRODUCT_IMAGE_ADDED", target_id=str(prod.pk)).count() == 3

    def test_primary_image_switch_update_ownership_and_post_commit_delete(
        self, settings, tmp_path, django_capture_on_commit_callbacks
    ):
        settings.MEDIA_ROOT = tmp_path
        p1 = _seed_product("HAZET-IMG/1")
        p2 = _seed_product("HAZET-IMG/2")
        admin = _auth_admin()

        # Upload first primary image
        f1 = SimpleUploadedFile("a.png", _make_image_bytes("PNG"), content_type="image/png")
        r1 = admin.post(
            f"/api/v1/products/{p1.sku}/images/",
            {"image": f1, "is_primary": "true"},
            format="multipart",
        )
        assert r1.status_code == 201
        img1_id = r1.json()["id"]
        assert r1.json()["is_primary"] is True

        # Upload second primary image -> clears first primary atomically
        f2 = SimpleUploadedFile("b.png", _make_image_bytes("PNG"), content_type="image/png")
        r2 = admin.post(
            f"/api/v1/products/{p1.sku}/images/",
            {"image": f2, "is_primary": "true"},
            format="multipart",
        )
        assert r2.status_code == 201
        img2_id = r2.json()["id"]
        assert ProductImage.objects.get(pk=img1_id).is_primary is False
        assert ProductImage.objects.get(pk=img2_id).is_primary is True

        # Ownership mismatch: trying to PATCH p1's image via p2's SKU -> 404
        r_mismatch = admin.patch(
            f"/api/v1/products/{p2.sku}/images/{img1_id}/",
            {"is_primary": True},
            format="json",
        )
        assert r_mismatch.status_code == 404

        # PATCH p1's img1 back to primary + update alt_text & display_order
        r_patch = admin.patch(
            f"/api/v1/products/{p1.sku}/images/{img1_id}/",
            {"is_primary": True, "alt_text": "Main view", "display_order": 0},
            format="json",
        )
        assert r_patch.status_code == 200
        assert r_patch.json()["is_primary"] is True
        assert ProductImage.objects.get(pk=img2_id).is_primary is False
        assert AuditLog.objects.filter(action="PRODUCT_IMAGE_UPDATED", target_id=str(p1.pk)).exists()

        # DELETE img1 -> 204, row deleted, physical file deleted post-commit, audit recorded
        stored_path = ProductImage.objects.get(pk=img1_id).image
        assert default_storage.exists(stored_path)

        with django_capture_on_commit_callbacks(execute=True):
            r_del = admin.delete(f"/api/v1/products/{p1.sku}/images/{img1_id}/")
        assert r_del.status_code == 204
        assert not ProductImage.objects.filter(pk=img1_id).exists()
        assert not default_storage.exists(stored_path)
        assert AuditLog.objects.filter(action="PRODUCT_IMAGE_DELETED", target_id=str(p1.pk)).exists()


    def test_decompression_bomb_rejected_as_400_and_unexpected_errors_not_swallowed(
        self, settings, tmp_path, monkeypatch
    ):
        from apps.products.image_services import validate_and_reencode_image

        settings.MEDIA_ROOT = tmp_path
        prod = _seed_product("HAZET-BOMB/1")
        admin = _auth_admin()

        # 20x20 = 400 pixels. With MAX_IMAGE_PIXELS=100, Pillow raises DecompressionBombError (> 2*100)
        monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 100)
        bomb_file = SimpleUploadedFile("bomb.png", _make_image_bytes("PNG", (20, 20)), content_type="image/png")
        r_err = admin.post(f"/api/v1/products/{prod.sku}/images/", {"image": bomb_file}, format="multipart")
        assert r_err.status_code == 400
        assert r_err.json()["error"]["code"] == "IMAGE_INVALID"

        # With MAX_IMAGE_PIXELS=300, 400 pixels triggers DecompressionBombWarning -> also 400 IMAGE_INVALID
        monkeypatch.setattr(Image, "MAX_IMAGE_PIXELS", 300)
        warn_file = SimpleUploadedFile("warn.png", _make_image_bytes("PNG", (20, 20)), content_type="image/png")
        r_warn = admin.post(f"/api/v1/products/{prod.sku}/images/", {"image": warn_file}, format="multipart")
        assert r_warn.status_code == 400
        assert r_warn.json()["error"]["code"] == "IMAGE_INVALID"

        # Unrelated unexpected RuntimeError is NOT swallowed into IMAGE_INVALID
        def _boom(*args, **kwargs):
            raise RuntimeError("unexpected internal failure")

        monkeypatch.setattr(Image, "open", _boom)
        f = SimpleUploadedFile("ok.png", b"dummy", content_type="image/png")
        with pytest.raises(RuntimeError, match="unexpected internal failure"):
            validate_and_reencode_image(f)
