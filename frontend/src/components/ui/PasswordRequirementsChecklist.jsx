import { FiCheck, FiMinus } from "react-icons/fi";

import { evaluatePasswordPolicy, PASSWORD_POLICY_RULES } from "../../utils/passwordPolicy.js";

const DEFAULT_LABELS = {
  minLength: "At least 8 characters",
  lowercase: "One lowercase letter (a-z)",
  uppercase: "One uppercase letter (A-Z)",
  number: "One number (0-9)",
  special: "One special character",
};

export function PasswordRequirementsChecklist({
  password = "",
  labels = DEFAULT_LABELS,
  className = "",
}) {
  const status = evaluatePasswordPolicy(password);

  return (
    <ul
      className={`th-pw-checklist${className ? ` ${className}` : ""}`}
      data-testid="password-requirements-checklist"
    >
      {PASSWORD_POLICY_RULES.map(({ key }) => {
        const satisfied = Boolean(status[key]);
        return (
          <li
            key={key}
            className={`th-pw-checklist__item${satisfied ? " is-satisfied" : ""}`}
            data-testid={`pw-rule-${key}`}
            data-satisfied={String(satisfied)}
          >
            <span className="th-pw-checklist__icon" aria-hidden="true">
              {satisfied ? <FiCheck size={13} /> : <FiMinus size={12} />}
            </span>
            <span>{labels[key] || DEFAULT_LABELS[key]}</span>
          </li>
        );
      })}
    </ul>
  );
}
