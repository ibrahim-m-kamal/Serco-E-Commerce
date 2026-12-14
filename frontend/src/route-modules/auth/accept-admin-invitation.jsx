import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import { useForm } from "react-hook-form";
import { Link, useParams, useSearchParams } from "react-router";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { acceptAdminInvitation } from "../../services/authService.js";
import { buildPageMeta } from "../../utils/seo.js";

function createAcceptInvitationSchema(t) {
  return z
    .object({
      new_password: z.string().min(8, t("auth.validation.passwordMin")),
      confirm_password: z.string().min(1, t("auth.validation.confirmPasswordRequired")),
    })
    .refine((d) => d.new_password === d.confirm_password, {
      path: ["confirm_password"],
      message: t("auth.validation.passwordsMismatch"),
    });
}

export function meta({ params }) {
  return buildPageMeta({
    title: "Accept Admin Invitation",
    locale: params.lang || "ar",
    noindex: true,
  });
}

export default function AcceptAdminInvitationRoute() {
  const { token: paramToken } = useParams();
  const [searchParams] = useSearchParams();
  const token = (paramToken || searchParams.get("token") || "").trim();

  const { locale, t } = useLocale();
  const [done, setDone] = useState(false);
  const [serverError, setServerError] = useState(null);

  const schema = useMemo(() => createAcceptInvitationSchema(t), [t]);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(schema),
    defaultValues: { new_password: "", confirm_password: "" },
  });

  async function onSubmit({ new_password }) {
    if (!token) {
      setServerError(t("auth.acceptAdminInvitationMissingToken"));
      return;
    }
    setServerError(null);
    try {
      await acceptAdminInvitation({ token, new_password });
      setDone(true);
    } catch (err) {
      setServerError(err?.message || t("common.errorGeneric"));
    }
  }

  return (
    <section className="mx-auto" style={{ maxWidth: 460 }}>
      <div className="th-card">
        <h1 className="h4 mb-2">{t("auth.acceptAdminInvitationTitle")}</h1>
        <p className="text-muted small mb-4">{t("auth.acceptAdminInvitationSubtitle")}</p>
        {done ? (
          <Alert variant="success" role="status">
            <p className="mb-2">{t("auth.acceptAdminInvitationSuccess")}</p>
            <Link to={`/${locale}/signin`} className="btn btn-primary btn-sm">
              {t("auth.signInTitle")}
            </Link>
          </Alert>
        ) : !token ? (
          <Alert variant="danger" role="alert">
            {t("auth.acceptAdminInvitationMissingToken")}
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
                id="invite-new-password"
                type="password"
                label={t("auth.newPassword")}
                error={errors.new_password?.message}
                required
                {...register("new_password")}
              />
              <AppInput
                id="invite-confirm-password"
                type="password"
                label={t("auth.confirmPassword")}
                error={errors.confirm_password?.message}
                required
                {...register("confirm_password")}
              />
              <AppButton type="submit" className="w-100" loading={isSubmitting}>
                {t("auth.acceptAdminInvitationSubmit")}
              </AppButton>
            </form>
          </>
        )}
      </div>
    </section>
  );
}
