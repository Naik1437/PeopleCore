// OpenAPI foundation. Message 2+ extends `paths` with each business module.
const err = { description: "Error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const json = (ref: string) => ({ "application/json": { schema: { $ref: `#/components/schemas/${ref}` } } });

export const openapi = {
  openapi: "3.0.3",
  info: { title: "PeopleCore API", version: "0.1.0", description: "HRMS business API (synthetic data only)." },
  servers: [{ url: "/api/v1" }],
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
    schemas: {
      Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" }, requestId: { type: "string" } } } } },
      Tokens: { type: "object", properties: { accessToken: { type: "string" }, refreshToken: { type: "string" }, tokenType: { type: "string" }, expiresIn: { type: "integer" } } },
      Login: { type: "object", required: ["email", "password"], properties: { email: { type: "string", format: "email" }, password: { type: "string" } } },
      Refresh: { type: "object", required: ["refreshToken"], properties: { refreshToken: { type: "string" } } },
    },
  },
  paths: {
    "/auth/login": { post: { tags: ["auth"], summary: "Login", requestBody: { required: true, content: json("Login") }, responses: { 200: { description: "Tokens", content: json("Tokens") }, 400: err, 401: err, 429: err } } },
    "/auth/refresh": { post: { tags: ["auth"], summary: "Rotate refresh token", requestBody: { required: true, content: json("Refresh") }, responses: { 200: { description: "Tokens", content: json("Tokens") }, 401: err } } },
    "/auth/logout": { post: { tags: ["auth"], summary: "Revoke refresh-token family", requestBody: { required: true, content: json("Refresh") }, responses: { 204: { description: "Revoked" } } } },
    "/auth/me": { get: { tags: ["auth"], summary: "Current user", security: [{ bearer: [] }], responses: { 200: { description: "User" }, 401: err } } },
  },
};
