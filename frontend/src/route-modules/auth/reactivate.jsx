import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import { useForm } from "react-hook-form";
import { Link } from "react-router";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { reactivateAccount } from "../../services/authService.js";
import { buildPageMeta } from "../../utils/seo.js";

function createStep1Schema(t) {
  return z.object({
    email: z.string().email(t("auth.validation.invalidEmail")),
    password: z.string().min(1, t("auth.validation.passwordRequired")),
  });
}

function createStep2Schema(t) {
  return z.object({
    token: z.string().min(1, t("auth.validation.tokenRequired")),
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
  const step2Schema = useMemo(() => createStep2Schema(t), [t]);

  const step1Form = useForm({
    resolver: zodResolver(step1Schema),
    defaultValues: { email: "", password: "" },
  });

  const step2Form = useForm({
    resolver: zodResolver(step2Schema),
    defaultValues: { token: "" },
  });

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
    <section className="mx-auto" style={{ maxWidth: 460 }}>
      <div className="th-card">
        <h1 className="h4 mb-4">{t("auth.reactivateTitle")}</h1>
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
              error={step1Form.formState.errors.email?.message}
              disabled={step1Form.formState.isSubmitting}
              required
              {...step1Form.register("email")}
            />
            <AppInput
              id="react-password"
              type="password"
              label={t("auth.password")}
              error={step1Form.formState.errors.password?.message}
              disabled={step1Form.formState.isSubmitting}
              required
              {...step1Form.register("password")}
            />
            <AppButton
              type="submit"
              className="w-100"
              loading={step1Form.formState.isSubmitting}
              disabled={step1Form.formState.isSubmitting}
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
              error={step2Form.formState.errors.token?.message}
              disabled={step2Form.formState.isSubmitting}
              required
              {...step2Form.register("token")}
            />
            <AppButton
              type="submit"
              className="w-100"
              loading={step2Form.formState.isSubmitting}
              disabled={step2Form.formState.isSubmitting}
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
      </div>
    </section>
  );
}
