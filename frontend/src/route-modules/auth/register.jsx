import { zodResolver } from "@hookform/resolvers/zod";
import { useMemo, useState } from "react";
import { Alert } from "react-bootstrap";
import { useForm, useWatch } from "react-hook-form";
import { useNavigate } from "react-router";
import { z } from "zod";

import { AppButton } from "../../components/ui/AppButton.jsx";
import { AppInput } from "../../components/ui/AppInput.jsx";
import { AppSelect } from "../../components/ui/AppSelect.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { buildPageMeta } from "../../utils/seo.js";

function createRegisterSchema(t) {
  return z
    .object({
      email: z.string().email(t("auth.validation.invalidEmail")),
      password: z.string().min(8, t("auth.validation.passwordMin")),
      first_name: z.string().min(1, t("auth.validation.firstNameRequired")),
      last_name: z.string().min(1, t("auth.validation.lastNameRequired")),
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
      if (val.customer_type === "BUSINESS") {
        if (!val.company_name) {
          ctx.addIssue({
            code: "custom",
            path: ["company_name"],
            message: t("auth.validation.businessFieldRequired"),
          });
        }
        if (!val.tax_registration_number) {
          ctx.addIssue({
            code: "custom",
            path: ["tax_registration_number"],
            message: t("auth.validation.businessFieldRequired"),
          });
        }
        if (!val.commercial_register_number) {
          ctx.addIssue({
            code: "custom",
            path: ["commercial_register_number"],
            message: t("auth.validation.businessFieldRequired"),
          });
        }
        if (!val.contact_person_name) {
          ctx.addIssue({
            code: "custom",
            path: ["contact_person_name"],
            message: t("auth.validation.businessFieldRequired"),
          });
        }
        if (!val.contact_person_phone && !val.contact_person_email) {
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
  const [serverError, setServerError] = useState(null);

  const registerSchema = useMemo(() => createRegisterSchema(t), [t]);
  const {
    register,
    control,
    setError,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: {
      email: "",
      password: "",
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

  const customerType = useWatch({ control, name: "customer_type" });

  async function onSubmit(values) {
    setServerError(null);
    const payload = {
      email: values.email,
      password: values.password,
      first_name: values.first_name,
      last_name: values.last_name,
      customer_type: values.customer_type,
      preferred_language_code: locale,
      ...(values.phone ? { phone: values.phone } : {}),
    };
    if (values.customer_type === "BUSINESS") {
      payload.company_name = values.company_name;
      payload.tax_registration_number = values.tax_registration_number;
      payload.commercial_register_number = values.commercial_register_number;
      payload.contact_person_name = values.contact_person_name;
      if (values.contact_person_phone) payload.contact_person_phone = values.contact_person_phone;
      if (values.contact_person_email) payload.contact_person_email = values.contact_person_email;
    }
    try {
      await registerUser(payload);
      navigate(`/${locale}/`, { replace: true });
    } catch (err) {
      if (err.code === "EMAIL_ALREADY_REGISTERED") {
        setError("email", { message: err.message });
      } else if (Array.isArray(err.details?.field_errors)) {
        for (const fe of err.details.field_errors) {
          if (fe.field) setError(fe.field, { message: fe.message });
        }
      } else {
        setServerError(err.message);
      }
    }
  }

  return (
    <section className="mx-auto" style={{ maxWidth: 560 }}>
      <div className="th-card">
        <h1 className="h4 mb-4">{t("auth.registerTitle")}</h1>
        {serverError && (
          <Alert variant="danger" role="alert">
            {serverError}
          </Alert>
        )}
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
          <div className="row">
            <div className="col-md-6">
              <AppInput
                id="reg-first-name"
                label={t("auth.firstName")}
                error={errors.first_name?.message}
                required
                {...register("first_name")}
              />
            </div>
            <div className="col-md-6">
              <AppInput
                id="reg-last-name"
                label={t("auth.lastName")}
                error={errors.last_name?.message}
                required
                {...register("last_name")}
              />
            </div>
          </div>
          <AppInput
            id="reg-email"
            type="email"
            label={t("auth.email")}
            error={errors.email?.message}
            required
            {...register("email")}
          />
          <AppInput
            id="reg-password"
            type="password"
            label={t("auth.password")}
            error={errors.password?.message}
            required
            {...register("password")}
          />
          <AppInput id="reg-phone" label={t("auth.phone")} {...register("phone")} />

          {customerType === "BUSINESS" && (
            <>
              <AppInput
                id="reg-company"
                label={t("auth.companyName")}
                error={errors.company_name?.message}
                required
                {...register("company_name")}
              />
              <AppInput
                id="reg-tax"
                label={t("auth.taxRegNumber")}
                error={errors.tax_registration_number?.message}
                required
                {...register("tax_registration_number")}
              />
              <AppInput
                id="reg-cr"
                label={t("auth.commercialRegNumber")}
                error={errors.commercial_register_number?.message}
                required
                {...register("commercial_register_number")}
              />
              <AppInput
                id="reg-contact-name"
                label={t("auth.contactPersonName")}
                error={errors.contact_person_name?.message}
                required
                {...register("contact_person_name")}
              />
              <AppInput
                id="reg-contact-phone"
                label={t("auth.contactPersonPhone")}
                error={errors.contact_person_phone?.message}
                {...register("contact_person_phone")}
              />
              <AppInput
                id="reg-contact-email"
                type="email"
                label={t("auth.contactPersonEmail")}
                {...register("contact_person_email")}
              />
            </>
          )}

          <AppButton type="submit" className="w-100" loading={isSubmitting}>
            {t("auth.registerTitle")}
          </AppButton>
        </form>
      </div>
    </section>
  );
}
