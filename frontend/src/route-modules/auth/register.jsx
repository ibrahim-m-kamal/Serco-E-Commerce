import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo } from "react";
import { useForm, useWatch } from "react-hook-form";
import { Link, useNavigate } from "react-router";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { PasswordRequirementsChecklist } from "../../components/ui/PasswordRequirementsChecklist.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { notify } from "../../utils/notify.js";
import { evaluatePasswordPolicy } from "../../utils/passwordPolicy.js";
import { buildPageMeta } from "../../utils/seo.js";

function createRegisterSchema(t) {
  return z
    .object({
      email: z.string().trim().min(1, "").email(t("auth.validation.invalidEmail")),
      password: z
        .string()
        .min(1, t("auth.validation.passwordRequired"))
        .refine((val) => evaluatePasswordPolicy(val).isValid, {
          message: t("auth.validation.passwordComplexity"),
        }),
      confirm_password: z.string().min(1, t("auth.validation.confirmPasswordRequired")),
      first_name: z.string().trim().min(1, t("auth.validation.firstNameRequired")),
      last_name: z.string().trim().min(1, t("auth.validation.lastNameRequired")),
      phone: z.string().optional(),
      customer_type: z.enum(["INDIVIDUAL", "BUSINESS"]),
      company_name: z.string().optional(),
      tax_registration_number: z.string().optional(),
      commercial_register_number: z.string().optional(),
      contact_person_name: z.string().optional(),
      contact_person_phone: z.string().optional(),
      contact_person_email: z.string().optional(),
    })
    .superRefine((val, ctx) => {
      if (val.password !== val.confirm_password) {
        ctx.addIssue({
          code: "custom",
          path: ["confirm_password"],
          message: t("auth.validation.passwordsMismatch"),
        });
      }

      if (val.customer_type === "BUSINESS") {
        if (!val.company_name?.trim()) {
          ctx.addIssue({
            code: "custom",
            path: ["company_name"],
            message: t("auth.validation.businessFieldRequired"),
          });
        }
        if (!val.tax_registration_number?.trim()) {
          ctx.addIssue({
            code: "custom",
            path: ["tax_registration_number"],
            message: t("auth.validation.businessFieldRequired"),
          });
        }
        if (!val.commercial_register_number?.trim()) {
          ctx.addIssue({
            code: "custom",
            path: ["commercial_register_number"],
            message: t("auth.validation.businessFieldRequired"),
          });
        }
        if (!val.contact_person_name?.trim()) {
          ctx.addIssue({
            code: "custom",
            path: ["contact_person_name"],
            message: t("auth.validation.businessFieldRequired"),
          });
        }
        if (!val.contact_person_phone?.trim() && !val.contact_person_email?.trim()) {
          ctx.addIssue({
            code: "custom",
            path: ["contact_person_phone"],
            message: t("auth.validation.contactRequired"),
          });
        }
      }
    });
}

export function meta({ params }) {
  return buildPageMeta({ title: "Register", locale: params.lang || "ar", noindex: true });
}

export default function RegisterRoute() {
  const { locale, t } = useLocale();
  const { register: registerUser } = useAuth();
  const navigate = useNavigate();

  const registerSchema = useMemo(() => createRegisterSchema(t), [t]);
  const {
    register,
    control,
    setError,
    handleSubmit,
    formState: { errors, isSubmitting, isSubmitted, touchedFields },
  } = useForm({
    resolver: zodResolver(registerSchema),
    mode: "onSubmit",
    reValidateMode: "onChange",
    defaultValues: {
      email: "",
      password: "",
      confirm_password: "",
      first_name: "",
      last_name: "",
      phone: "",
      customer_type: "INDIVIDUAL",
      company_name: "",
      tax_registration_number: "",
      commercial_register_number: "",
      contact_person_name: "",
      contact_person_phone: "",
      contact_person_email: "",
    },
  });

  const watchedValues = useWatch({ control });
  const customerType = watchedValues.customer_type || "INDIVIDUAL";
  const passwordValue = watchedValues.password || "";
  const confirmPasswordValue = watchedValues.confirm_password || "";

  const baseRequiredFilled = Boolean(
    watchedValues.first_name?.trim() &&
    watchedValues.last_name?.trim() &&
    watchedValues.email?.trim() &&
    passwordValue &&
    confirmPasswordValue
  );

  const businessRequiredFilled =
    customerType !== "BUSINESS" ||
    Boolean(
      watchedValues.company_name?.trim() &&
      watchedValues.tax_registration_number?.trim() &&
      watchedValues.commercial_register_number?.trim() &&
      watchedValues.contact_person_name?.trim() &&
      (watchedValues.contact_person_phone?.trim() || watchedValues.contact_person_email?.trim())
    );

  const canSubmit = baseRequiredFilled && businessRequiredFilled;

  const hasPasswordMismatch = Boolean(
    confirmPasswordValue &&
    passwordValue !== confirmPasswordValue &&
    (touchedFields.confirm_password || isSubmitted)
  );

  const confirmPasswordError = isSubmitted
    ? errors.confirm_password?.message
    : hasPasswordMismatch
      ? t("auth.validation.passwordsMismatch")
      : undefined;

  const checklistLabels = {
    minLength: t("auth.passwordRequirements.minLength"),
    lowercase: t("auth.passwordRequirements.lowercase"),
    uppercase: t("auth.passwordRequirements.uppercase"),
    number: t("auth.passwordRequirements.number"),
    special: t("auth.passwordRequirements.special"),
  };

  async function onSubmit(values) {
    const payload = {
      email: values.email.trim(),
      password: values.password,
      first_name: values.first_name.trim(),
      last_name: values.last_name.trim(),
      customer_type: values.customer_type,
      preferred_language_code: locale,
      ...(values.phone?.trim() ? { phone: values.phone.trim() } : {}),
    };
    if (values.customer_type === "BUSINESS") {
      payload.company_name = values.company_name.trim();
      payload.tax_registration_number = values.tax_registration_number.trim();
      payload.commercial_register_number = values.commercial_register_number.trim();
      payload.contact_person_name = values.contact_person_name.trim();
      if (values.contact_person_phone?.trim()) {
        payload.contact_person_phone = values.contact_person_phone.trim();
      }
      if (values.contact_person_email?.trim()) {
        payload.contact_person_email = values.contact_person_email.trim();
      }
    }
    try {
      const data = await registerUser(payload);
      const isBusiness =
        values.customer_type === "BUSINESS" || data?.account?.customer_type === "BUSINESS";
      const isBusinessApproved = data?.account?.business_approval_status === "APPROVED";
      if (isBusiness && !isBusinessApproved) {
        notify.info(t("common.toast.registerB2bPending"));
      } else {
        notify.success(t("common.toast.registerB2cSuccess"));
      }
      navigate(`/${locale}/`, { replace: true });
    } catch (err) {
      if (err?.code === "THROTTLED" || err?.status === 429) {
        notify.warning(t("common.toast.registerThrottled"));
      } else if (err?.code === "EMAIL_ALREADY_REGISTERED") {
        setError("email", { message: err.message });
      } else if (Array.isArray(err?.details?.field_errors) && err.details.field_errors.length > 0) {
        for (const fe of err.details.field_errors) {
          if (fe.field) setError(fe.field, { message: fe.message });
        }
      } else if (err?.message) {
        notify.error(err.message);
      }
    }
  }

  return (
    <section className="th-auth-shell th-auth-shell--wide" aria-labelledby="register-heading">
      <div className="th-auth-card">
        <div className="th-auth-header">
          <img src="/images/Hazet-Logo.png" alt={t("brand.name")} className="th-auth-logo mb-3" />
          <div>
            <span className="th-auth-eyebrow">{t("brand.name")}</span>
          </div>
          <h1 id="register-heading" className="th-auth-title">
            {t("auth.registerTitle")}
          </h1>
          <p className="th-auth-subtitle">{t("auth.registerSubtitle")}</p>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} noValidate>
          <AppSelect
            id="reg-type"
            label={t("auth.customerType")}
            options={[
              { value: "INDIVIDUAL", label: t("auth.individual") },
              { value: "BUSINESS", label: t("auth.business") },
            ]}
            {...register("customer_type")}
          />

          <div className="row g-3">
            <div className="col-md-6">
              <AppInput
                id="reg-first-name"
                label={t("auth.firstName")}
                autoComplete="given-name"
                error={isSubmitted ? errors.first_name?.message : undefined}
                required
                {...register("first_name")}
              />
            </div>
            <div className="col-md-6">
              <AppInput
                id="reg-last-name"
                label={t("auth.lastName")}
                autoComplete="family-name"
                error={isSubmitted ? errors.last_name?.message : undefined}
                required
                {...register("last_name")}
              />
            </div>
          </div>

          <AppInput
            id="reg-email"
            type="email"
            label={t("auth.email")}
            autoComplete="email"
            error={isSubmitted ? errors.email?.message : undefined}
            required
            {...register("email")}
          />

          <AppInput
            id="reg-password"
            type="password"
            label={t("auth.password")}
            autoComplete="new-password"
            error={isSubmitted ? errors.password?.message : undefined}
            required
            passwordToggle
            showPasswordLabel={t("auth.showPassword")}
            hidePasswordLabel={t("auth.hidePassword")}
            {...register("password")}
          />

          <PasswordRequirementsChecklist password={passwordValue} labels={checklistLabels} />

          <AppInput
            id="reg-confirm-password"
            type="password"
            label={t("auth.confirmPassword")}
            autoComplete="new-password"
            error={confirmPasswordError}
            required
            passwordToggle
            showPasswordLabel={t("auth.showPassword")}
            hidePasswordLabel={t("auth.hidePassword")}
            {...register("confirm_password")}
          />

          <AppInput
            id="reg-phone"
            label={t("auth.phone")}
            autoComplete="tel"
            {...register("phone")}
          />

          {customerType === "BUSINESS" && (
            <div className="th-auth-business-fields">
              <AppInput
                id="reg-company"
                label={t("auth.companyName")}
                error={isSubmitted ? errors.company_name?.message : undefined}
                required
                {...register("company_name")}
              />
              <div className="row g-3">
                <div className="col-md-6">
                  <AppInput
                    id="reg-tax"
                    label={t("auth.taxRegNumber")}
                    error={isSubmitted ? errors.tax_registration_number?.message : undefined}
                    required
                    {...register("tax_registration_number")}
                  />
                </div>
                <div className="col-md-6">
                  <AppInput
                    id="reg-cr"
                    label={t("auth.commercialRegNumber")}
                    error={isSubmitted ? errors.commercial_register_number?.message : undefined}
                    required
                    {...register("commercial_register_number")}
                  />
                </div>
              </div>
              <AppInput
                id="reg-contact-name"
                label={t("auth.contactPersonName")}
                error={isSubmitted ? errors.contact_person_name?.message : undefined}
                required
                {...register("contact_person_name")}
              />
              <div className="row g-3">
                <div className="col-md-6">
                  <AppInput
                    id="reg-contact-phone"
                    label={t("auth.contactPersonPhone")}
                    error={isSubmitted ? errors.contact_person_phone?.message : undefined}
                    {...register("contact_person_phone")}
                  />
                </div>
                <div className="col-md-6">
                  <AppInput
                    id="reg-contact-email"
                    type="email"
                    label={t("auth.contactPersonEmail")}
                    {...register("contact_person_email")}
                  />
                </div>
              </div>
            </div>
          )}

          <AppButton
            type="submit"
            className="w-100 th-auth-submit mt-2"
            loading={isSubmitting}
            disabled={!canSubmit || isSubmitting}
            loadingLabel={t("common.loading")}
          >
            {t("auth.registerTitle")}
          </AppButton>
        </form>

        <div className="th-auth-footer">
          <div className="th-auth-footer-row">
            <span className="text-muted">{t("auth.haveAccountPrompt")}</span>
            <Link to={`/${locale}/signin`} className="th-auth-link">
              {t("auth.signInTitle")}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
