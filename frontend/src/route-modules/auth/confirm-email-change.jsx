import { useEffect, useState } from "react";
import { Alert } from "react-bootstrap";
import { Link, useParams } from "react-router";

import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { confirmEmailChange } from "../../services/authService.js";
import { buildPageMeta } from "../../utils/seo.js";

export function meta({ params }) {
  return buildPageMeta({
    title: "Confirm Email Change",
    locale: params.lang || "ar",
    noindex: true,
  });
}

export default function ConfirmEmailChangeRoute() {
  const { token } = useParams();
  const { locale, t } = useLocale();
  const { clearAuthState } = useAuth();
  const [status, setStatus] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;
    confirmEmailChange({ token })
      .then(() => {
        if (!active) return;
        clearAuthState();
        setStatus("success");
      })
      .catch((err) => {
        if (!active) return;
        setErrorMessage(err.message);
        setStatus("error");
      });
    return () => {
      active = false;
    };
  }, [token, clearAuthState]);

  return (
    <section className="mx-auto" style={{ maxWidth: 460 }}>
      <div className="th-card">
        <h1 className="h4 mb-3">{t("auth.confirmEmailTitle")}</h1>
        {status === "loading" && <p className="text-muted">{t("common.loading")}</p>}
        {status === "success" && (
          <Alert variant="success" role="status">
            <p className="mb-2">{t("auth.emailChangeConfirmed")}</p>
            <Link to={`/${locale}/signin`} className="btn btn-primary btn-sm">
              {t("auth.signInTitle")}
            </Link>
          </Alert>
        )}
        {status === "error" && (
          <Alert variant="danger" role="alert">
            {errorMessage}
          </Alert>
        )}
      </div>
    </section>
  );
}
