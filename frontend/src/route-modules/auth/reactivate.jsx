import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import { useForm, useWatch } from "react-hook-form";
import { Link } from "react-router";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { reactivateAccount } from "../../services/authService.js";
import { buildPageMeta } from "../../utils/seo.js";

function createStep1Schema(t) {
  return z.object({
    email: z.string().trim().min(1, "").email(t("auth.validation.invalidEmail")),
    password: z.string().min(1, ""),
  });
}

function createStep2Schema() {
  return z.object({
    token: z.string().trim().min(1, ""),
  });
}

export function meta({ params }) {
  return buildPageMeta({ title: "Reactivate Account", locale: params.lang || "ar", noindex: true });
}

export default function ReactivateRoute() {
  const { locale, t } = useLocale();
  const [step, setStep] = useState(1);
  const [credentials, setCredentials] = useState({ email: "", password: "" });
  const [error, setError] = useState(null);

  const step1Schema = useMemo(() => createStep1Schema(t), [t]);
  const step2Schema = useMemo(() => createStep2Schema(), []);

  const step1Form = useForm({
    resolver: zodResolver(step1Schema),
    mode: "onChange",
    defaultValues: { email: "", password: "" },
  });

  const step2Form = useForm({
    resolver: zodResolver(step2Schema),
    mode: "onChange",
    defaultValues: { token: "" },
  });

  const step1Email = useWatch({ control: step1Form.control, name: "email" });
  const step1Password = useWatch({ control: step1Form.control, name: "password" });
  const step2Token = useWatch({ control: step2Form.control, name: "token" });

  const isStep1EmailEmpty = !step1Email?.trim();
  const isStep1PasswordEmpty = !step1Password;
  const isStep2TokenEmpty = !step2Token?.trim();

  async function handleStep1(values) {
    setError(null);
    try {
      await reactivateAccount({ email: values.email, password: values.password, confirm: false });
      setCredentials({ email: values.email, password: values.password });
      setStep(2);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleStep2(values) {
    setError(null);
    try {
      await reactivateAccount({
        email: credentials.email,
        password: credentials.password,
        confirm: true,
        token: values.token,
      });
      setStep(3);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <section className="th-auth-shell" aria-labelledby="reactivate-heading">
      <div className="th-auth-card">
        <div className="th-auth-header">
          <img
            src="/images/Hazet-Logo.png"
            alt={t("brand.name")}
            className="th-brand-logo-img mb-3"
          />
          <div>
            <span className="th-auth-eyebrow">{t("brand.name")}</span>
          </div>
          <h1 id="reactivate-heading" className="th-auth-title">
            {t("auth.reactivateTitle")}
          </h1>
          <p className="th-auth-subtitle">{t("auth.reactivateSubtitle")}</p>
        </div>

        {error && (
          <Alert variant="danger" role="alert">
            {error}
          </Alert>
        )}

        {step === 1 && (
          <form onSubmit={step1Form.handleSubmit(handleStep1)} noValidate>
            <AppInput
              id="react-email"
              type="email"
              label={t("auth.email")}
              autoComplete="email"
              error={!isStep1EmailEmpty ? step1Form.formState.errors.email?.message : undefined}
              disabled={step1Form.formState.isSubmitting}
              required
              showRequiredTooltip={isStep1EmailEmpty}
              requiredTooltipText={t("common.fieldRequiredTooltip")}
              {...step1Form.register("email")}
            />
            <AppInput
              id="react-password"
              type="password"
              label={t("auth.password")}
              autoComplete="current-password"
              error={
                !isStep1PasswordEmpty ? step1Form.formState.errors.password?.message : undefined
              }
              disabled={step1Form.formState.isSubmitting}
              required
              showRequiredTooltip={isStep1PasswordEmpty}
              requiredTooltipText={t("common.fieldRequiredTooltip")}
              passwordToggle
              showPasswordLabel={t("auth.showPassword")}
              hidePasswordLabel={t("auth.hidePassword")}
              {...step1Form.register("password")}
            />
            <AppButton
              type="submit"
              className="w-100"
              loading={step1Form.formState.isSubmitting}
              disabled={!step1Form.formState.isValid || step1Form.formState.isSubmitting}
              loadingLabel={t("common.loading")}
            >
              {t("auth.reactivateStep1Btn")}
            </AppButton>
          </form>
        )}

        {step === 2 && (
          <form onSubmit={step2Form.handleSubmit(handleStep2)} noValidate>
            <AppInput
              id="react-token"
              label={t("auth.token")}
              error={!isStep2TokenEmpty ? step2Form.formState.errors.token?.message : undefined}
              disabled={step2Form.formState.isSubmitting}
              required
              showRequiredTooltip={isStep2TokenEmpty}
              requiredTooltipText={t("common.fieldRequiredTooltip")}
              {...step2Form.register("token")}
            />
            <AppButton
              type="submit"
              className="w-100"
              loading={step2Form.formState.isSubmitting}
              disabled={!step2Form.formState.isValid || step2Form.formState.isSubmitting}
              loadingLabel={t("common.loading")}
            >
              {t("auth.reactivateStep2Btn")}
            </AppButton>
          </form>
        )}

        {step === 3 && (
          <Alert variant="success" role="status">
            <p className="mb-2">{t("auth.reactivateSuccess")}</p>
            <Link to={`/${locale}/signin`} className="btn btn-primary btn-sm">
              {t("auth.signInTitle")}
            </Link>
          </Alert>
        )}

        {step !== 3 && (
          <div className="th-auth-footer text-center">
            <Link to={`/${locale}/signin`} className="th-auth-link small">
              {t("auth.backToSignIn")}
            </Link>
          </div>
        )}
      </div>
    </section>
  );
}
