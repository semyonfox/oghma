// the shapes every documented route repeats
type Schema = Record<string, unknown>;

/** an optional query parameter, text unless told otherwise */
export const query = (
  name: string,
  schema: Schema = { type: "string" },
  description?: string,
) => ({
  name,
  in: "query",
  required: false,
  schema,
  ...(description && { description }),
});

export const idInPath = () => ({
  name: "id",
  in: "path",
  required: true,
  schema: { type: "string", format: "uuid" },
});

export const jsonBody = (schema: Schema = {}) => ({
  required: true,
  content: { "application/json": { schema: { type: "object", ...schema } } },
});

export const answers = (meanings: Record<number, string>) =>
  Object.fromEntries(
    Object.entries(meanings).map(([status, description]) => [
      status,
      { description },
    ]),
  );

/** for a route that needs a signed-in session */
export const sessionAnswers = (meanings: Record<number, string>) =>
  answers({ 401: "Unauthorized", ...meanings });

/** a public page or file, in each format it can be asked for */
export const fileAnswers = (description: string, ...formats: string[]) => ({
  "200": {
    description,
    content: Object.fromEntries(
      formats.map((format) => [
        format,
        {
          schema: { type: format === "application/json" ? "object" : "string" },
        },
      ]),
    ),
  },
});
