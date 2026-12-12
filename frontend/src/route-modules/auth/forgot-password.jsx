import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import { useForm } from "react-hook-form";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { requestPasswordReset } from "../../services/authService.js";
import { buildPageMeta } from "../../utils/seo.js";

function createForgotSchema(t) {
  return z.object({
    email: z.string().email(t("auth.validation.invalidEmail")),
  });
}

export function meta({ params }) {
  return buildPageMeta({ title: "Forgot Password", locale: params.lang || "ar", noindex: true });
}

export default function ForgotPasswordRoute() {
  const { t } = useLocale();
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState(null);

  const forgotSchema = useMemo(() => createForgotSchema(t), [t]);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(forgotSchema), defaultValues: { email: "" } });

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
    <section className="mx-auto" style={{ maxWidth: 460 }}>
      <div className="th-card">
        <h1 className="h4 mb-4">{t("auth.forgotPasswordTitle")}</h1>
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
                error={errors.email?.message}
                required
                {...register("email")}
              />
              <AppButton type="submit" className="w-100" loading={isSubmitting}>
                {t("auth.forgotPasswordTitle")}
              </AppButton>
            </form>
          </>
        )}
      </div>
    </section>
  );
}
