import { useEffect, useRef } from "react";
import { FiX } from "react-icons/fi";

const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

function getFocusableElements(container) {
  if (!container) return [];
  return Array.from(container.querySelectorAll(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.hasAttribute("disabled") && el.getAttribute("aria-hidden") !== "true"
  );
}

export function NavDrawer({
  open,
  onClose,
  title,
  closeLabel = "Close",
  initialFocusRef = null,
  children,
  testId = "nav-drawer",
}) {
  const dialogRef = useRef(null);
  const previousFocusRef = useRef(null);

  useEffect(() => {
    if (!open || typeof document === "undefined") return undefined;

    // 1. Capture trigger element for focus restoration
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // 2. Lock body scroll and save exact previous overflow
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    // 3. Mark sibling background elements inert/aria-hidden without affecting the drawer
    const dialogEl = dialogRef.current;
    const savedSiblings = [];
    const wrapperEl = dialogEl?.parentElement;
    if (wrapperEl && wrapperEl.parentElement) {
      const container = wrapperEl.parentElement;
      for (const sibling of Array.from(container.children)) {
        if (sibling === wrapperEl) continue;
        savedSiblings.push({
          el: sibling,
          prevInert: sibling.hasAttribute("inert"),
          prevAriaHidden: sibling.getAttribute("aria-hidden"),
        });
        sibling.setAttribute("inert", "");
        sibling.setAttribute("aria-hidden", "true");
      }
    }

    // 4. Move initial focus into the drawer
    const target = initialFocusRef?.current || getFocusableElements(dialogEl)[0] || dialogEl;
    if (target && typeof target.focus === "function") {
      target.focus();
    }

    // 5. Keyboard Escape + Tab/Shift+Tab focus trap
    function handleKeyDown(e) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose?.();
        return;
      }

      if (e.key !== "Tab") return;
      const focusables = getFocusableElements(dialogRef.current);
      if (focusables.length === 0) {
        e.preventDefault();
        dialogRef.current?.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !dialogRef.current?.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialogRef.current?.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = prevOverflow;

      for (const { el, prevInert, prevAriaHidden } of savedSiblings) {
        if (!prevInert) {
          el.removeAttribute("inert");
        }
        if (prevAriaHidden === null) {
          el.removeAttribute("aria-hidden");
        } else {
          el.setAttribute("aria-hidden", prevAriaHidden);
        }
      }

      const trigger = previousFocusRef.current;
      previousFocusRef.current = null;
      if (trigger && trigger.isConnected && typeof trigger.focus === "function") {
        trigger.focus();
      }
    };
  }, [open, onClose, initialFocusRef]);

  if (!open) return null;

  return (
    <div data-testid={`${testId}-portal`}>
      <div
        className="th-nav-drawer-backdrop"
        onClick={onClose}
        aria-hidden="true"
        data-testid={`${testId}-backdrop`}
      />
      <aside
        ref={dialogRef}
        className="th-nav-drawer"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        data-testid={testId}
      >
        <div className="th-nav-drawer__header">
          <span className="fw-bold">{title}</span>
          <button
            type="button"
            className="btn btn-sm th-btn-accent d-inline-flex align-items-center justify-content-center"
            onClick={onClose}
            aria-label={closeLabel}
          >
            <FiX size={16} aria-hidden="true" />
          </button>
        </div>
        <div className="th-nav-drawer__body">{children}</div>
      </aside>
    </div>
  );
}
