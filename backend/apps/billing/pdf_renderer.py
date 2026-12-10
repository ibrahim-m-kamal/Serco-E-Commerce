"""AD-24 On-Demand Bilingual Invoice PDF Renderer (fpdf2 2.9.0 + uharfbuzz 0.57.0 + Amiri OFL 1.1)."""
from __future__ import annotations

from pathlib import Path
from typing import Any

from django.db import connection
from fpdf import FPDF

FONTS_DIR = Path(__file__).resolve().parent / "fonts"
AMIRI_REGULAR = FONTS_DIR / "Amiri-Regular.ttf"
AMIRI_BOLD = FONTS_DIR / "Amiri-Bold.ttf"

# Unicode Left-to-Right Isolate (LRI) & Pop Directional Isolate (PDI) per AD-24
LRI = "\u2066"
PDI = "\u2069"


def isolate_ltr(value: str) -> str:
    """Wrap LTR tokens (invoice numbers, SKUs, dates, tax IDs, amounts) inside RTL text."""
    return f"{LRI}{value}{PDI}"


def render_invoice_pdf(invoice: Any, *, lang: str = "ar") -> bytes:
    """Render an immutable Invoice snapshot to in-memory PDF bytes strictly outside DB transactions."""
    if connection.in_atomic_block:
        raise RuntimeError("AD-24 violation: Invoice PDF rendering must occur outside database transactions.")

    is_rtl = lang == "ar"
    pdf = FPDF(orientation="P", unit="mm", format="A4")
    pdf.set_auto_page_break(auto=True, margin=15)
    pdf.add_font("Amiri", "", str(AMIRI_REGULAR))
    pdf.add_font("Amiri", "B", str(AMIRI_BOLD))
    pdf.set_text_shaping(use_shaping_engine=True)
    pdf.add_page()

    align = "R" if is_rtl else "L"
    issued_str = invoice.issued_at.strftime("%Y-%m-%d %H:%M UTC")

    # Header
    pdf.set_font("Amiri", "B", 16)
    title = "فاتورة ضريبية" if is_rtl else "TAX INVOICE"
    if invoice.status == "VOID":
        title = f"{title} (ملغاة)" if is_rtl else f"{title} (VOID)"
    pdf.cell(0, 10, title, align="C", new_x="LMARGIN", new_y="NEXT")

    pdf.set_font("Amiri", "", 11)
    if is_rtl:
        meta_lines = [
            f"رقم الفاتورة: {isolate_ltr(invoice.invoice_number)}",
            f"رقم الطلب: {isolate_ltr(invoice.sales_order.order_number)}",
            f"تاريخ الإصدار: {isolate_ltr(issued_str)}",
            f"البائع: {invoice.seller_name} — {invoice.seller_address}",
            f"تواصل البائع: {isolate_ltr(invoice.seller_phone)} | {isolate_ltr(invoice.seller_email)}",
            f"المشتري: {invoice.billed_to_name} — {invoice.billed_to_address}",
        ]
        if invoice.billed_to_tax_registration_number:
            meta_lines.append(
                f"الرقم الضريبي: {isolate_ltr(invoice.billed_to_tax_registration_number)}"
            )
    else:
        meta_lines = [
            f"Invoice Number: {invoice.invoice_number}",
            f"Order Number: {invoice.sales_order.order_number}",
            f"Issued At: {issued_str}",
            f"Seller: {invoice.seller_name} — {invoice.seller_address}",
            f"Seller Contact: {invoice.seller_phone} | {invoice.seller_email}",
            f"Billed To: {invoice.billed_to_name} — {invoice.billed_to_address}",
        ]
        if invoice.billed_to_tax_registration_number:
            meta_lines.append(f"Tax Registration No.: {invoice.billed_to_tax_registration_number}")

    for line in meta_lines:
        pdf.multi_cell(0, 7, line, align=align, new_x="LMARGIN", new_y="NEXT")

    pdf.ln(4)

    # Line items
    pdf.set_font("Amiri", "B", 11)
    header_text = (
        "المنتج / الرمز | الكمية | سعر الوحدة | الإجمالي"
        if is_rtl
        else "SKU / Item | Qty | Unit Price | Line Total"
    )
    pdf.cell(0, 8, header_text, border="B", align=align, new_x="LMARGIN", new_y="NEXT")

    pdf.set_font("Amiri", "", 10)
    for item in invoice.items.all().order_by("id"):
        item_name = item.name_ar_snapshot if is_rtl else item.name_en_snapshot
        if is_rtl:
            row_text = (
                f"{item_name} ({isolate_ltr(item.sku_snapshot)}) | "
                f"{isolate_ltr(str(item.quantity))} | "
                f"{isolate_ltr(f'{item.unit_price:.2f} {invoice.currency}')} | "
                f"{isolate_ltr(f'{item.line_total:.2f} {invoice.currency}')}"
            )
        else:
            row_text = (
                f"{item.sku_snapshot} — {item_name} | "
                f"{item.quantity} | "
                f"{item.unit_price:.2f} {invoice.currency} | "
                f"{item.line_total:.2f} {invoice.currency}"
            )
        pdf.multi_cell(0, 7, row_text, align=align, new_x="LMARGIN", new_y="NEXT")

    pdf.ln(4)

    # Totals
    pdf.set_font("Amiri", "B", 11)
    if is_rtl:
        totals = [
            f"المجموع الفرعي: {isolate_ltr(f'{invoice.subtotal:.2f} {invoice.currency}')}",
            f"ضريبة القيمة المضافة ({isolate_ltr(f'{invoice.vat_rate * 100:.2f}%')}): {isolate_ltr(f'{invoice.vat_amount:.2f} {invoice.currency}')}",
            f"الشحن: {isolate_ltr(f'{invoice.shipping_fee:.2f} {invoice.currency}')}",
            f"الإجمالي الكلي: {isolate_ltr(f'{invoice.total:.2f} {invoice.currency}')}",
        ]
    else:
        totals = [
            f"Subtotal: {invoice.subtotal:.2f} {invoice.currency}",
            f"VAT ({invoice.vat_rate * 100:.2f}%): {invoice.vat_amount:.2f} {invoice.currency}",
            f"Shipping: {invoice.shipping_fee:.2f} {invoice.currency}",
            f"Grand Total: {invoice.total:.2f} {invoice.currency}",
        ]

    for tline in totals:
        pdf.cell(0, 7, tline, align=align, new_x="LMARGIN", new_y="NEXT")

    return bytes(pdf.output())
