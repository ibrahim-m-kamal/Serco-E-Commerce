import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import { useForm } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { buildPageMeta } from "../../utils/seo.js";

function createLoginSchema(t) {
  return z.object({
    email: z.string().email(t("auth.validation.invalidEmail")),
    password: z.string().min(1, t("auth.validation.passwordRequired")),
  });
}

export function meta({ params }) {
  return buildPageMeta({ title: "Sign In", locale: params.lang || "ar", noindex: true });
}

export default function SignInRoute() {
  const { locale, t } = useLocale();
  const { login } = useAuth();
  const navigate = useNavigate();
  const [showPassword, setShowPassword] = useState(false);
  const [serverError, setServerError] = useState(null);

  const loginSchema = useMemo(() => createLoginSchema(t), [t]);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "" },
  });

  async function onSubmit(values) {
    setServerError(null);
    try {
      const data = await login(values);
      if (data.account && data.account.must_change_password) {
        navigate(`/${locale}/account/security`, { replace: true });
      } else {
        navigate(`/${locale}/`, { replace: true });
      }
    } catch (err) {
      setServerError(err);
    }
  }

  return (
    <section className="mx-auto" style={{ maxWidth: 460 }}>
      <div className="th-card">
        <h1 className="h4 mb-4">{t("auth.signInTitle")}</h1>
        {serverError && (
          <Alert variant="danger" role="alert">
            <div>{serverError.message}</div>
            {serverError.code === "ACCOUNT_INACTIVE" && (
              <div className="mt-2">
                <small>{t("auth.inactiveAccountHint")} </small>
                <Link to={`/${locale}/reactivate`}>{t("auth.reactivateLink")}</Link>
              </div>
            )}
          </Alert>
        )}
        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <AppInput
            id="signin-email"
            type="email"
            label={t("auth.email")}
            autoComplete="email"
            error={errors.email?.message}
            required
            {...register("email")}
          />
          <AppInput
            id="signin-password"
            type={showPassword ? "text" : "password"}
            label={t("auth.password")}
            autoComplete="current-password"
            error={errors.password?.message}
            required
            {...register("password")}
          />
          <div className="d-flex justify-content-between align-items-center mb-3">
            <button
              type="button"
              className="btn btn-link btn-sm p-0"
              onClick={() => setShowPassword((prev) => !prev)}
            >
              {showPassword ? t("auth.hidePassword") : t("auth.showPassword")}
            </button>
            <Link to={`/${locale}/forgot-password`} className="small">
              {t("auth.forgotPasswordLink")}
            </Link>
          </div>
          <AppButton type="submit" className="w-100" loading={isSubmitting}>
            {t("auth.signInTitle")}
          </AppButton>
        </form>
        <div className="mt-3 text-center small">
          <Link to={`/${locale}/reactivate`}>{t("auth.reactivateLink")}</Link>
        </div>
      </div>
    </section>
  );
}
