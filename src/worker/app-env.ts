import type { ApiKeyScope } from "../shared/types";

export type Principal =
  | { type: "admin"; via: "session" | "admin-token" }
  | { type: "key"; id: string; scope: ApiKeyScope }
  | { type: "inbox"; id: string };

export interface AppEnv {
  Bindings: Env;
  Variables: { principal: Principal | null };
}
