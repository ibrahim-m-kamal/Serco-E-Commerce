import { index, route } from "@react-router/dev/routes";

export default [
  index("route-modules/root-redirect.jsx"),
  route(":lang", "route-modules/language-layout.jsx", [
    index("route-modules/storefront/home.jsx"),
    route("forbidden", "route-modules/errors/forbidden.jsx"),
    route("server-error", "route-modules/errors/server-error.jsx"),
    route("*", "route-modules/errors/not-found.jsx", { id: "localized-not-found" }),
  ]),
  route("*", "route-modules/errors/not-found.jsx", { id: "root-not-found" }),
];
