// Vite replaces import.meta.env at build time; under vitest it is defined too (MODE "test").
interface ImportMeta {
  readonly env?: { readonly DEV?: boolean; readonly MODE?: string };
}
