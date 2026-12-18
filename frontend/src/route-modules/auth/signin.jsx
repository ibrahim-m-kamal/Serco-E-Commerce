import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import { useForm, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { notify } from "../../utils/notify.js";
import { buildPageMeta } from "../../utils/seo.js";

function createLoginSchema(t) {
  return z.object({
    email: z.string().trim().min(1, "").email(t("auth.validation.invalidEmail")),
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
  const [serverError, setServerError] = useState(null);

  const loginSchema = useMemo(() => createLoginSchema(t), [t]);
  const {
    register,
    handleSubmit,
    control,
    formState: { errors, isSubmitting, isSubmitted },
  } = useForm({
    resolver: zodResolver(loginSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: { email: "", password: "" },
  });

  const emailValue = useWatch({ control, name: "email" });
  const passwordValue = useWatch({ control, name: "password" });
  const canSubmit = Boolean(emailValue?.trim() && passwordValue);

  async function onSubmit(values) {
    setServerError(null);
    try {
      const data = await login(values);
      notify.success(t("common.toast.loginSuccess"));
      if (data.account && data.account.must_change_password) {
        navigate(`/${locale}/account/security`, { replace: true });
      } else if (data.account?.role === "CUSTOMER") {
        navigate(`/${locale}/account`, { replace: true });
      } else {
        navigate(`/${locale}/`, { replace: true });
      }
    } catch (err) {
      if (err?.code === "ACCOUNT_INACTIVE") {
        setServerError(err);
      } else if (err?.message) {
        notify.error(err.message);
      }
    }
  }

  return (
    <section className="th-auth-shell" aria-labelledby="signin-heading">
      <div className="th-auth-card">
        <div className="th-auth-header">
          <img src="/images/Hazet-Logo.png" alt={t("brand.name")} className="th-auth-logo mb-3" />
          <div>
            <span className="th-auth-eyebrow">{t("brand.name")}</span>
          </div>
          <h1 id="signin-heading" className="th-auth-title">
            {t("auth.signInTitle")}
          </h1>
          <p className="th-auth-subtitle">{t("auth.signInSubtitle")}</p>
        </div>

        {serverError && (
          <Alert variant="danger" role="alert" className="th-auth-alert">
            <div>{serverError.message}</div>
            {serverError.code === "ACCOUNT_INACTIVE" && (
              <div className="mt-2">
                <small>{t("auth.inactiveAccountHint")} </small>
                <Link to={`/${locale}/reactivate`} className="th-auth-link">
                  {t("auth.reactivateLink")}
                </Link>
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
            error={isSubmitted ? errors.email?.message : undefined}
            required
            requiredTooltipText={t("common.fieldRequiredTooltip")}
            {...register("email")}
          />
          <AppInput
            id="signin-password"
            type="password"
            label={t("auth.password")}
            autoComplete="current-password"
            error={isSubmitted ? errors.password?.message : undefined}
            required
            requiredTooltipText={t("common.fieldRequiredTooltip")}
            passwordToggle
            showPasswordLabel={t("auth.showPassword")}
            hidePasswordLabel={t("auth.hidePassword")}
            {...register("password")}
          />

          <div className="th-auth-aux-row">
            <Link to={`/${locale}/forgot-password`} className="th-auth-link small">
              {t("auth.forgotPasswordLink")}
            </Link>
          </div>

          <AppButton
            type="submit"
            className="w-100 th-auth-submit"
            loading={isSubmitting}
            disabled={!canSubmit || isSubmitting}
            loadingLabel={t("common.loading")}
          >
            {t("auth.signInTitle")}
          </AppButton>
        </form>

        <div className="th-auth-footer">
          <div className="th-auth-footer-row">
            <span className="text-muted">{t("auth.noAccountPrompt")}</span>
            <Link to={`/${locale}/register`} className="th-auth-link">
              {t("nav.register")}
            </Link>
          </div>
          <div>
            <Link to={`/${locale}/reactivate`} className="th-auth-link small">
              {t("auth.reactivateLink")}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
