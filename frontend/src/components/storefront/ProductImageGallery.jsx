import { useState } from "react";

import { resolveMediaUrl } from "../../utils/mediaUrl.js";

export function ProductImageGallery({ images = [], productName = "", t }) {
  const normalizedImages = (Array.isArray(images) ? images : [])
    .map((img) => {
      const url = resolveMediaUrl(img?.url);
      return url
        ? {
            id: img.id ?? url,
            url,
            alt: img.alt_text || productName || t("catalog.imageFallbackAlt"),
          }
        : null;
    })
    .filter(Boolean);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const safeIndex = selectedIndex < normalizedImages.length ? selectedIndex : 0;
  const activeImage = normalizedImages[safeIndex] || null;

  return (
    <div data-testid="product-image-gallery">
      <div
        className="bg-light rounded border d-flex align-items-center justify-content-center overflow-hidden mb-3"
        style={{ aspectRatio: "4 / 3" }}
      >
        {activeImage ? (
          <img
            src={activeImage.url}
            alt={activeImage.alt}
            className="w-100 h-100"
            style={{ objectFit: "contain" }}
          />
        ) : (
          <span
            className="text-muted small px-3 text-center"
            role="img"
            aria-label={t("catalog.imageFallbackAlt")}
          >
            {t("catalog.imageFallbackAlt")}
          </span>
        )}
      </div>

      {normalizedImages.length > 1 && (
        <div className="d-flex flex-wrap gap-2" role="group" aria-label={productName}>
          {normalizedImages.map((img, idx) => (
            <button
              key={img.id}
              type="button"
              onClick={() => setSelectedIndex(idx)}
              aria-pressed={idx === safeIndex}
              aria-label={`${img.alt} (${idx + 1})`}
              className={`btn p-1 border bg-light rounded ${
                idx === safeIndex ? "border-primary border-2" : "border-secondary-subtle"
              }`}
              style={{ width: 64, height: 64 }}
            >
              <img
                src={img.url}
                alt=""
                aria-hidden="true"
                className="w-100 h-100"
                style={{ objectFit: "contain" }}
              />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
