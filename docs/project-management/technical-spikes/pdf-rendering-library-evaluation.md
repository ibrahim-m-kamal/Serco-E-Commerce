# Technical Spike: PDF Rendering Library Evaluation for ToolHub (`AD-24`)

| Field | Value |
| --- | --- |
| Project | ToolHub (Serco E-Commerce — الشركة المصرية المتحدة للتجارة) |
| Document | `docs/project-management/technical-spikes/pdf-rendering-library-evaluation.md` |
| Related Decision | Architecture Decision `AD-24` (Invoice PDF rendered on demand, outside transaction; library left to implementation) |
| Scope | Isolated technical evaluation only — no production code, requirements, or `AD-24` modified |
| Date | 10 December 2026 |
| Status | **Completed Spike — Awaiting Project Owner Decision on `AD-24`** |

---

## 1. Executive Summary

This technical spike evaluated three Python PDF generation options for ToolHub's bilingual Arabic/English invoices (`API-063` `GET /api/v1/invoices/{invoice_number}/pdf/`):

1. **ReportLab + `arabic-reshaper` + `python-bidi`**
2. **WeasyPrint**
3. **fpdf2** (with `uharfbuzz` OpenType shaping)

All three candidates were installed in an isolated Python 3.13 virtual environment on Windows and tested against the exact same bilingual Serco/HAZET invoice dataset containing Arabic text, English text, mixed BiDi SKU/currency/date sentences, and multi-column tables. Generated PDFs were rendered to PNG via `pypdfium2` and inspected visually.

### Key Findings
- **WeasyPrint (70.0)** installed via `pip` but **failed on import** (`OSError: cannot load library 'libgobject-2.0-0': error 0x7e`) because it requires external native GTK/Pango/GLib DLLs on Windows (and corresponding system packages on Linux).
- **ReportLab (5.1.3) + `arabic-reshaper` (3.1.0) + `python-bidi` (0.6.12)** installed cleanly as pure wheels and generated a PDF, **but visual inspection revealed two severe bilingual rendering defects**:
  1. Multi-line wrapped Arabic table cells render in **reversed bottom-to-top line order** because `python-bidi` reorders strings visually before ReportLab performs left-to-right line wrapping.
  2. Arabic substrings embedded inside English paragraphs (e.g., bilingual product names or customer addresses) render as **disconnected, reversed glyphs** unless manually split and pre-reshaped segment by segment.
- **fpdf2 (2.9.0) + `uharfbuzz` (0.57.0)** installed cleanly as pure wheels with **zero external OS/native DLL dependencies**, used native HarfBuzz OpenType shaping + Unicode UAX #9 BiDi via `pdf.set_text_shaping(True)`, and produced **clean, connected Arabic glyphs, correct top-to-bottom multi-line wrapping in RTL table cells, and properly shaped Arabic inside English paragraphs**.

### Technical Recommendation (Pending Owner Approval)
- **Recommended candidate:** **`fpdf2` (with `uharfbuzz`)** — it delivers the most reliable bilingual Arabic/English rendering with zero native OS setup friction on Windows or Linux.
- **Final decision boundary:** `AD-24` remains **open** until the project owner explicitly approves this recommendation.

---

## 2. Environment and Test Setup

- **Operating System:** Windows (Windows 10 Pro 22H2, Build 19045; target developer baseline includes Windows 11).
- **Python Version:** Python `3.13.2` (`C:\Users\compu city\AppData\Local\Programs\Python\Python313\tools\python.exe`).
- **Isolation:** All packages, fonts, test scripts, generated PDFs, and rendered PNGs were isolated inside a temporary scratch directory (`.../scratch/pdf_spike/.venv`) outside the repository (`backend/` and `requirements/*.txt` were untouched).
- **Visual Verification Pipeline:** Generated PDFs were rasterized at `2.0x` scale (~144 DPI, `1191 × 1684 px` A4) using `pypdfium2` and inspected visually.

---

## 3. Exact Versions of Tested Libraries

Installed inside the isolated `.venv` via `pip install`:

| Package | Exact Tested Version | Role |
| --- | --- | --- |
| `reportlab` | `5.1.3` | Candidate 1 PDF engine |
| `arabic-reshaper` | `3.1.0` | Candidate 1 Arabic glyph joining |
| `python-bidi` | `0.6.12` | Candidate 1 BiDi reordering |
| `weasyprint` | `70.0` | Candidate 2 HTML/CSS PDF engine (failed import on Windows) |
| `fpdf2` | `2.9.0` | Candidate 3 PDF engine |
| `uharfbuzz` | `0.57.0` | Candidate 3 OpenType shaping engine |
| `pillow` | `13.0.0` | Transitive dependency (images/fonts) |
| `fonttools` | `4.69.1` | Font parsing/subsetting |
| `pypdfium2` | `5.15.2` | PDF-to-PNG rasterizer for visual verification |

*(Additional WeasyPrint pure-Python dependencies installed: `cffi 2.1.1`, `pydyf 0.13.0`, `tinyhtml5 2.1.0`, `tinycss2 1.5.1`, `cssselect2 0.10.1`, `Pyphen 0.19.0`, `brotli 1.2.1`, `zopfli 0.4.3`.)*

---

## 4. Font Name, License, and Source

Because default Windows system fonts (e.g., `Arial`, `Tahoma`) cannot be assumed on Linux production hosts, an explicitly licensed, redistributable TrueType font covering both **Arabic** and **Latin** scripts was downloaded and bundled in the test fixture:

| Attribute | Value |
| --- | --- |
| **Font Family** | **Amiri** (`Amiri-Regular.ttf`, `431,116` bytes; `Amiri-Bold.ttf`, `413,480` bytes) |
| **License** | **SIL Open Font License 1.1** (`OFL.txt`, `4,389` bytes) — permits bundling and embedding in commercial and academic applications |
| **Source** | Google Fonts repository: `https://github.com/google/fonts/raw/main/ofl/amiri/` |
| **Production Note** | Either `Amiri` or another OFL bilingual pair (e.g., `Cairo` or `Noto Sans Arabic` + `Noto Sans`) should be committed under `backend/apps/billing/assets/fonts/` during Phase 2 so PDF rendering never depends on OS-installed fonts. |

---

## 5. Test Cases and Actual Results

Every candidate was tested with an identical bilingual invoice dataset containing:
- **Arabic:** `الشركة المصرية المتحدة للتجارة (سيركو)`, `فاتورة ضريبية مبسطة`, customer name & Arabic address, Arabic product names (`مفتاح ربط هزت مقاس 17 مم`, `طقم مفكات احترافي 6 قطع`), `إجمالي الفاتورة المستحق`, `ضريبة القيمة المضافة (14%)`.
- **English:** `Serco — Egyptian United Trading Co.`, `TH-INV-2026-000042`, `TH-ORD-2026-000042`, `Al-Noor Engineering LLC`, `Tax Reg: 123-456-789`, `HAZET 600N-17 Combination Wrench 17mm`, `HAZET 810/6 Screwdriver Set (6 pcs)`, unit prices, VAT, shipping, and grand total.
- **Mixed BiDi:**
  - Arabic base sentence with English SKU & currency: `تم إصدار الفاتورة رقم TH-INV-2026-000042 لطلب العميل من منتجات HAZET 600N-17 بمبلغ EGP 1,250.50 بتاريخ 2026-12-10.`
  - English base sentence with Arabic parentheses: `Issued invoice TH-INV-2026-000042 for HAZET 600N-17 (طقم ومفتاح ربط) — Amount: EGP 1,250.50 on 2026-12-10.`
  - Mixed-direction table cells and currency values (`EGP 1,250.50`, `EGP 4,959.00`).

### 5.1 Candidate 1: ReportLab (`5.1.3`) + `arabic-reshaper` (`3.1.0`) + `python-bidi` (`0.6.12`)
- **Generated File:** `reportlab_invoice.pdf` (`42,789` bytes, 1 page), rasterized to `reportlab_page1.png` (`1191 × 1684 px`).
- **Observed Results (Visual Inspection):**
  - **Single-line Arabic & headers:** Rendered connected and right-aligned (`فاتورة ضريبية مبسطة`, `الشركة المصرية المتحدة للتجارة (سيركو)`).
  - **FAIL — Multi-line wrapped Arabic table cells:** Every wrapped cell in `المنتج (عربي)` rendered lines **bottom-to-top**:
    - Row 1 rendered `(HAZET 600N-17) 17 مم` on line 1 and `مفتاح ربط هزت مقاس` on line 2.
    - Row 2 rendered `HAZET 810/6 — 6 قطع` on line 1 and `طقم مفكات احترافي` on line 2.
    - Row 3 rendered `EGP 1,250.50 مع شحن بقيمة` on line 1 and `لقمة ربط 1/2 بوصة` on line 2.
    *(Root cause: `arabic_reshaper` + `get_display()` produces a visual string before ReportLab `Paragraph` wraps lines left-to-right.)*
  - **FAIL — Arabic inside English paragraph:** `Issued invoice TH-INV-2026-000042 for HAZET 600N-17 (طقم ومفتاح ربط)` rendered as disconnected, reversed glyphs: `(ط ب ر ح ا ت ف م و م ق ط)`.
  - **RTL numeric/date sequences:** `2026-12-10` and `123-456-789` reversed to `10-12-2026` and `789-456-123` inside RTL sentences due to standard Unicode BiDi without explicit directional isolation (`\u2066...\u2069`).

### 5.2 Candidate 2: WeasyPrint (`70.0`)
- **Generated File:** **None** (could not import library).
- **Observed Results:**
  - `pip install weasyprint` succeeded, but `import weasyprint` raised:
    `OSError: cannot load library 'libgobject-2.0-0': error 0x7e. Additionally, ctypes.util.find_library() did not manage to locate a library called 'libgobject-2.0-0'`
  - Even on a machine with `C:\msys64\mingw64\bin` present on `PATH`, the required Pango/GObject/GTK3 DLLs were absent.

### 5.3 Candidate 3: `fpdf2` (`2.9.0`) + `uharfbuzz` (`0.57.0`)
- **Generated File:** `fpdf2_invoice.pdf` (`44,101` bytes, 1 page), rasterized to `fpdf2_page1.png` (`1191 × 1684 px`).
- **Observed Results (Visual Inspection):**
  - **PASS — Arabic shaping & ligatures:** All Arabic words (`الشركة المصرية المتحدة للتجارة`, `فاتورة ضريبية مبسطة`, `إجمالي الفاتورة المستحق`) rendered smoothly with full HarfBuzz ligatures and connected glyphs.
  - **PASS — Multi-line wrapped Arabic table cells:** Every wrapped cell in `المنتج (عربي)` read cleanly **top-to-bottom**:
    - Row 1: `مفتاح ربط هزت مقاس 17 مم` (line 1) → `(HAZET 600N-17)` (line 2).
    - Row 2: `طقم مفكات احترافي 6 قطع —` (line 1) → `HAZET 810/6` (line 2).
    - Row 3: `لقمة ربط 1/2 بوصة مع شحن بقيمة EGP` (line 1) → `1,250.50` (line 2). *(Using a non-breaking space `\u00A0` between `EGP` and `1,250.50` prevents mid-currency line splits.)*
  - **PASS — Mixed BiDi in English paragraph:** `Issued invoice TH-INV-2026-000042 for HAZET 600N-17 (طقم ومفتاح ربط) — Amount: EGP 1,250.50 on 2026-12-10.` rendered `(طقم ومفتاح ربط)` connected and properly ordered automatically.
  - **Layout note observed:** `fpdf2`'s `pdf.table()` defaults `first_row_as_headings=True`, which bolded row 1 of the metadata/totals tables; passing `first_row_as_headings=False` resolves this cleanly.
  - **BiDi numeric note:** Like ReportLab, hyphenated sequences (`2026-12-10`, `123-456-789`) inside RTL paragraphs are reordered by UAX #9 unless wrapped with Unicode LTR Isolate characters (`\u2066...\u2069`).

---

## 6. Windows Installation & Deployment Issues

| Candidate | Windows `pip install` | Native OS Dependencies | Production Linux Portability |
| --- | --- | --- | --- |
| **ReportLab + reshaper + bidi** | Clean pure/prebuilt wheels | None | Portable pure/prebuilt wheels (`reportlab`, `pillow`) |
| **WeasyPrint** | `pip` installs, **runtime fails** | **High friction:** Requires external GTK3/MSYS2 Pango, Cairo, GObject, HarfBuzz DLLs + `WEASYPRINT_DLL_DIRECTORIES` config | Requires OS packages (`libpango-1.0-0`, `libpangocairo-1.0-0`, `libgdk-pixbuf2.0-0`, `shared-mime-info`) in container/VM |
| **fpdf2 + uharfbuzz** | Clean prebuilt wheels | **None** (`uharfbuzz` ships self-contained `abi3` binary wheels for Windows and Linux) | Highly portable; zero external OS shared-library setup |

---

## 7. Side-by-Side Comparison Table

| Criterion | ReportLab + reshaper + bidi | WeasyPrint (Windows Default) | `fpdf2` + `uharfbuzz` |
| --- | --- | --- | --- |
| **Arabic shaping** | Partial (requires manual `arabic_reshaper`) | Untested at runtime (blocked by missing DLLs; uses Pango/HarfBuzz) | **Pass** (native HarfBuzz via `set_text_shaping(True)`) |
| **RTL direction** | Breaks across wrapped lines | Untested at runtime (blocked) | **Pass** (native UAX #9 BiDi + `Align.R`) |
| **BiDi mixed text** | Fails on Arabic inside English text; wraps backwards | Untested at runtime (blocked) | **Pass** (handles Arabic-in-English and English-in-Arabic) |
| **Tables** | Manual `Paragraph` wrapping breaks RTL cells | Untested at runtime (blocked) | **Pass** (`pdf.table()` with per-column alignment) |
| **Typography** | TTF embedding works, lacks OpenType ligatures | Untested at runtime (blocked) | **Pass** (TTF subsetting + full HarfBuzz ligatures) |
| **Layout** | Strong (`Platypus`), but RTL wrapping defect | HTML/CSS (when native libs exist) | **Good** (`pdf.table()`, headers, footers, auto page breaks) |
| **Windows setup** | Easy (`pip` only) | **Fails out-of-the-box** (`libgobject-2.0-0` missing) | **Easy** (`pip` only, zero DLLs) |
| **Production portability** | High | Medium (requires OS-level Pango/Cairo packages) | **High** (self-contained Python/wheel stack) |
| **Django integration** | Pure Python service returning `bytes` (`BytesIO`) | HTML template -> PDF bytes | Pure Python service returning `bytes` (`pdf.output()`) |
| **Maintenance** | 3 libraries + brittle BiDi workarounds | Low Python code, high OS/DLL maintenance | **Low** (2 self-contained packages: `fpdf2`, `uharfbuzz`) |
| **Actual output quality** | **Defective** on wrapped & mixed cells | **Failed to run** | **Clean, legible, production-viable** |

---

## 8. Test Artifacts Reference (Isolated Outside Repo)

During execution, the following artifacts were generated and verified in the temporary scratch directory (outside Git/repository source):
- `reportlab_invoice.pdf` (`42,789` bytes) → `reportlab_page1.png` (`1191 × 1684 px`)
- `fpdf2_invoice.pdf` (`44,101` bytes) → `fpdf2_page1.png` (`1191 × 1684 px`)

All temporary virtual environment files and artifacts are cleaned up after evaluation so the repository stays clean.

---

## 9. Known Limitations and Unresolved Risks

1. **Hyphenated Dates & Tax Numbers in RTL Paragraphs (verified):** Under standard Unicode UAX #9 BiDi, sequences like `2026-12-10` or `123-456-789` inside an RTL Arabic line reverse segment order (`10-12-2026`). **Mitigation:** Wrap dates, SKUs, invoice numbers, and currency strings (`EGP 1,250.50`) in Unicode directional isolates (`\u2066...\u2069`) + non-breaking spaces (`\u00A0`) in the invoice formatting helper.
2. **Programmatic Layout vs. HTML/CSS:** `fpdf2` builds layouts programmatically in Python (cells/tables/margins) rather than from Django HTML templates. While very maintainable for a structured invoice (`DM-60`/`DM-61`), pixel-exact brand redesigns require Python layout updates rather than CSS edits.
3. **Linux Production Verification (Untested in This Spike):** `fpdf2` + `uharfbuzz` was executed on Windows only. Production Linux deployment (`AD-23`) still requires smoke-testing during Phase 2 CI/deployment setup, though `uharfbuzz` publishes standard `manylinux` wheels.

---

## 10. Technical Recommendation & Rationale

**Recommended Candidate:** **`fpdf2` (`>=2.9`) + `uharfbuzz`** (with bundled SIL OFL bilingual font such as **Amiri**).

**Evidence-Based Rationale:**
- **Correctness:** It was the **only** candidate tested on Windows that rendered connected Arabic glyphs, multi-line wrapped RTL table cells in proper top-to-bottom order, and mixed Arabic/English paragraphs without broken glyphs or reversed wrapping.
- **Zero Windows/OS Friction:** Unlike WeasyPrint (which fails on `import` without external GTK/Pango DLLs), `fpdf2` + `uharfbuzz` installs via `pip` with zero system libraries, keeping Windows 11 developer onboarding and Linux deployment uniform and simple.
- **Fit for `AD-24`:** `pdf.output()` returns raw PDF `bytes` directly in memory, fitting `AD-24`'s requirement to render invoice PDFs on demand outside database transactions without temporary files.

---

## 11. Decision Status (`AD-24` Boundary)

> **Important:** This report provides an evidence-based **technical recommendation only**. Architecture Decision **`AD-24`** remains **unresolved** until the project owner (**Ibrahim**) explicitly approves the choice of `fpdf2` + `uharfbuzz` (or selects an alternative) before `WP-08` (`API-063`) implementation begins.
