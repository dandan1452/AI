export declare const SAFE_CHILD_ENV_ALLOWLIST: readonly string[]
export declare function buildSanitizedChildEnv(
  sourceEnv?: Record<string, string | undefined>,
): Record<string, string>
export declare function consumeAndPurgeSecretEnv(
  targetEnv?: Record<string, string | undefined>,
): { deepseekKey: string; doubaoKey: string }
