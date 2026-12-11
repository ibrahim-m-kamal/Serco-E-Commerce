import { redirect } from "react-router";

import { DEFAULT_LOCALE } from "../localization/localeConfig.js";

export function loader() {
  return redirect(`/${DEFAULT_LOCALE}/`, 302);
}

export default function RootRedirect() {
  return null;
}
