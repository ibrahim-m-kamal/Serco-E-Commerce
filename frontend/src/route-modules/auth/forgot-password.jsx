import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import { useForm, useWatch } from "react-hook-form";
import { Link } from "react-router";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { requestPasswordReset } from "../../services/authService.js";
import { buildPageMeta } from "../../utils/seo.js";

function createForgotSchema(t) {
  return z.object({
    email: z.string().trim().min(1, "").email(t("auth.validation.invalidEmail")),
  });
}

export function meta({ params }) {
  return buildPageMeta({ title: "Forgot Password", locale: params.lang || "ar", noindex: true });
}

export default function ForgotPasswordRoute() {
  const { locale, t } = useLocale();
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState(null);

  const forgotSchema = useMemo(() => createForgotSchema(t), [t]);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting, isValid },
  } = useForm({
    resolver: zodResolver(forgotSchema),
    mode: "onChange",
    defaultValues: { email: "" },
  });

  const emailValue = useWatch({ control, name: "email" });
  const isEmailEmpty = !emailValue?.trim();

  async function onSubmit({ email }) {
    setServerError(null);
    try {
      await requestPasswordReset(email);
      setSubmitted(true);
    } catch (err) {
      setServerError(err.message);
    }
  }

  return (
    <section className="th-auth-shell" aria-labelledby="forgot-heading">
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
          <h1 id="forgot-heading" className="th-auth-title">
            {t("auth.forgotPasswordTitle")}
          </h1>
          <p className="th-auth-subtitle">{t("auth.forgotPasswordSubtitle")}</p>
        </div>

        {submitted ? (
          <Alert variant="info" role="status">
            {t("auth.forgotNeutralSuccess")}
          </Alert>
        ) : (
          <>
            {serverError && (
              <Alert variant="danger" role="alert">
                {serverError}
              </Alert>
            )}
            <form onSubmit={handleSubmit(onSubmit)} noValidate>
              <AppInput
                id="forgot-email"
                type="email"
                label={t("auth.email")}
                autoComplete="email"
                error={!isEmailEmpty ? errors.email?.message : undefined}
                required
                showRequiredTooltip={isEmailEmpty}
                requiredTooltipText={t("common.fieldRequiredTooltip")}
                {...register("email")}
              />
              <AppButton
                type="submit"
                className="w-100"
                loading={isSubmitting}
                disabled={!isValid || isSubmitting}
                loadingLabel={t("common.loading")}
              >
                {t("auth.forgotPasswordTitle")}
              </AppButton>
            </form>
          </>
        )}

        <div className="th-auth-footer text-center">
          <Link to={`/${locale}/signin`} className="th-auth-link small">
            {t("auth.backToSignIn")}
          </Link>
        </div>
      </div>
    </section>
  );
}
