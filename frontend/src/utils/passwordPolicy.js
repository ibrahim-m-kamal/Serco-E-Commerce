export const PASSWORD_POLICY_RULES = [
  { key: "minLength", test: (pw) => pw.length >= 8 },
  { key: "lowercase", test: (pw) => /[a-z]/.test(pw) },
  { key: "uppercase", test: (pw) => /[A-Z]/.test(pw) },
  { key: "number", test: (pw) => /[0-9]/.test(pw) },
  { key: "special", test: (pw) => /[^A-Za-z0-9\s]/.test(pw) },
];

export function evaluatePasswordPolicy(password = "") {
  const value = typeof password === "string" ? password : "";
  const results = {};
  let isValid = true;

  for (const rule of PASSWORD_POLICY_RULES) {
    const passed = rule.test(value);
    results[rule.key] = passed;
    if (!passed) {
      isValid = false;
    }
  }

  return {
    ...results,
    isValid,
  };
}
