"""Secure product image validation, re-encoding, and CRUD services (API-035..037)."""
from __future__ import annotations

import io
import logging
import os
import uuid
import warnings
from typing import Any

from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.db import models, transaction
from PIL import Image, UnidentifiedImageError

from apps.products.models import Product, ProductImage
from apps.products.services import _audit_meta
from common.audit import record_audit
from common.exceptions import ToolHubDomainError

logger = logging.getLogger("toolhub.products.images")

MAX_IMAGE_BYTES = 5 * 1024 * 1024  # 5 MB
ALLOWED_EXTENSIONS = frozenset({".jpg", ".jpeg", ".png", ".webp"})
ALLOWED_MIME_TYPES = frozenset({"image/jpeg", "image/png", "image/webp"})
FORMAT_TO_EXT = {
    "JPEG": ".jpg",
    "PNG": ".png",
    "WEBP": ".webp",
}


def _safe_delete_storage_file(path: str) -> None:
    if not path:
        return
    try:
        if default_storage.exists(path):
            default_storage.delete(path)
    except Exception:
        logger.exception("failed_to_delete_product_image_file path=%s", path)


def validate_and_reencode_image(uploaded_file: Any) -> tuple[bytes, str]:
    """Validate size, extension, MIME, and actual image bytes; re-encode to strip metadata.

    Returns (clean_bytes, canonical_extension).
    """
    if uploaded_file is None:
        raise ToolHubDomainError("IMAGE_INVALID", message="No image file was provided.")

    size = getattr(uploaded_file, "size", None)
    if size is not None and size > MAX_IMAGE_BYTES:
        raise ToolHubDomainError(
            "IMAGE_INVALID",
            message="Image exceeds the maximum allowed size of 5 MB.",
        )

    orig_name = str(getattr(uploaded_file, "name", "") or "")
    ext = os.path.splitext(orig_name)[1].lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise ToolHubDomainError(
            "IMAGE_INVALID",
            message="Unsupported image file extension. Allowed: .jpg, .jpeg, .png, .webp.",
        )

    content_type = str(getattr(uploaded_file, "content_type", "") or "").lower().split(";")[0].strip()
    if content_type not in ALLOWED_MIME_TYPES:
        raise ToolHubDomainError(
            "IMAGE_INVALID",
            message="Unsupported image MIME type. Allowed: image/jpeg, image/png, image/webp.",
        )

    raw_bytes = uploaded_file.read()
    if not raw_bytes or len(raw_bytes) > MAX_IMAGE_BYTES:
        raise ToolHubDomainError(
            "IMAGE_INVALID",
            message="Image is empty or exceeds the maximum allowed size of 5 MB.",
        )

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw_bytes)) as img_verify:
                img_format = (img_verify.format or "").upper()
                img_verify.verify()
    except (
        UnidentifiedImageError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
    ) as exc:
        raise ToolHubDomainError(
            "IMAGE_INVALID",
            message="Uploaded file is not a valid image.",
        ) from exc

    if img_format not in FORMAT_TO_EXT:
        raise ToolHubDomainError(
            "IMAGE_INVALID",
            message="Decoded image format is not allowed.",
        )

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(io.BytesIO(raw_bytes)) as img:
                img.load()
                out = io.BytesIO()
                if img_format == "JPEG":
                    clean_img = img.convert("RGB") if img.mode not in ("RGB", "L") else img
                    clean_img.save(out, format="JPEG", quality=90, optimize=True)
                elif img_format == "PNG":
                    clean_img = img.convert("RGBA") if img.mode == "P" else img
                    clean_img.save(out, format="PNG", optimize=True)
                else:
                    clean_img = img.convert("RGBA") if img.mode == "P" else img
                    clean_img.save(out, format="WEBP", quality=90)
                reencoded = out.getvalue()
    except (
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
        OSError,
        ValueError,
    ) as exc:
        raise ToolHubDomainError(
            "IMAGE_INVALID",
            message="Failed to decode or re-encode the uploaded image.",
        ) from exc

    return reencoded, FORMAT_TO_EXT[img_format]


def _image_snapshot(img: ProductImage) -> dict[str, Any]:
    return {
        "id": img.pk,
        "product_id": img.product_id,
        "image": img.image,
        "alt_text": img.alt_text,
        "is_primary": img.is_primary,
        "display_order": img.display_order,
    }


def upload_product_image(
    *,
    actor: Any,
    sku: str,
    uploaded_file: Any,
    alt_text: str | None = None,
    is_primary: bool = False,
    display_order: int | None = None,
    request: Any = None,
) -> ProductImage:
    """API-035: Validate, re-encode, store, and record ProductImage atomically."""
    if display_order is not None and display_order < 0:
        raise ToolHubDomainError(
            "VALIDATION_ERROR",
            message="display_order must be non-negative.",
            details={
                "field_errors": [
                    {"field": "display_order", "code": "min_value", "message": "Must be >= 0."}
                ]
            },
        )

    # Validate & re-encode outside DB transaction so we don't hold locks during image processing
    clean_bytes, canonical_ext = validate_and_reencode_image(uploaded_file)

    saved_path: str | None = None
    try:
        with transaction.atomic():
            product = Product.objects.select_for_update().filter(sku=sku).first()
            if product is None:
                raise ToolHubDomainError("NOT_FOUND", message="Product not found.")

            if is_primary:
                ProductImage.objects.filter(product=product, is_primary=True).update(is_primary=False)

            if display_order is None:
                max_order = product.images.aggregate(m=models.Max("display_order"))["m"]
                resolved_order = 0 if max_order is None else int(max_order) + 1
            else:
                resolved_order = display_order

            rel_path = f"products/{product.pk}/{uuid.uuid4().hex}{canonical_ext}"
            saved_path = default_storage.save(rel_path, ContentFile(clean_bytes))

            img = ProductImage.objects.create(
                product=product,
                image=saved_path,
                alt_text=alt_text,
                is_primary=is_primary,
                display_order=resolved_order,
            )
            record_audit(
                action="PRODUCT_IMAGE_ADDED",
                target_type="PRODUCT",
                target_id=str(product.pk),
                actor_account=actor,
                outcome="SUCCESS",
                previous_values=None,
                new_values=_image_snapshot(img),
                **_audit_meta(request),
            )
            return img
    except Exception:
        if saved_path:
            _safe_delete_storage_file(saved_path)
        raise


def update_product_image(
    *,
    actor: Any,
    sku: str,
    image_id: int,
    alt_text: Any = ...,
    is_primary: bool | None = None,
    display_order: int | None = None,
    request: Any = None,
) -> ProductImage:
    """API-036: Update alt_text, is_primary, display_order atomically with primary invariant."""
    with transaction.atomic():
        product = Product.objects.select_for_update().filter(sku=sku).first()
        if product is None:
            raise ToolHubDomainError("NOT_FOUND", message="Product not found.")

        img = ProductImage.objects.select_for_update().filter(product=product, pk=image_id).first()
        if img is None:
            raise ToolHubDomainError("NOT_FOUND", message="Product image not found.")

        previous = _image_snapshot(img)
        update_fields: list[str] = []

        if alt_text is not ...:
            img.alt_text = alt_text
            update_fields.append("alt_text")

        if display_order is not None and display_order != img.display_order:
            img.display_order = display_order
            update_fields.append("display_order")

        if is_primary is not None and is_primary != img.is_primary:
            if is_primary:
                ProductImage.objects.filter(product=product, is_primary=True).exclude(pk=img.pk).update(
                    is_primary=False
                )
            img.is_primary = is_primary
            update_fields.append("is_primary")

        if update_fields:
            update_fields.append("updated_at")
            img.save(update_fields=update_fields)

        record_audit(
            action="PRODUCT_IMAGE_UPDATED",
            target_type="PRODUCT",
            target_id=str(product.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=previous,
            new_values=_image_snapshot(img),
            **_audit_meta(request),
        )
        return img


def delete_product_image(
    *,
    actor: Any,
    sku: str,
    image_id: int,
    request: Any = None,
) -> None:
    """API-037: Delete ProductImage row and schedule post-commit file cleanup."""
    with transaction.atomic():
        product = Product.objects.select_for_update().filter(sku=sku).first()
        if product is None:
            raise ToolHubDomainError("NOT_FOUND", message="Product not found.")

        img = ProductImage.objects.select_for_update().filter(product=product, pk=image_id).first()
        if img is None:
            raise ToolHubDomainError("NOT_FOUND", message="Product image not found.")

        previous = _image_snapshot(img)
        file_path = img.image
        img.delete()

        record_audit(
            action="PRODUCT_IMAGE_DELETED",
            target_type="PRODUCT",
            target_id=str(product.pk),
            actor_account=actor,
            outcome="SUCCESS",
            previous_values=previous,
            new_values=None,
            **_audit_meta(request),
        )
        transaction.on_commit(lambda: _safe_delete_storage_file(file_path))
