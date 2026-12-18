import type { ValidationError } from '../types';
/** Valid tool categories */
export declare const VALID_CATEGORIES: readonly ["web", "data", "file", "dev", "ai", "capture", "misc"];
/** Tool name pattern: verb_target (e.g. read_pdf, take_screenshot) */
export declare const NAME_PATTERN: RegExp;
/** Minimum description length */
export declare const MIN_DESCRIPTION_LENGTH = 10;
export interface ValidatableParams {
    name?: string;
    description?: string;
    category?: string;
    tags?: string[];
    [key: string]: unknown;
}
interface RegistryLike {
    get(name: string): unknown | null;
}
interface ValidationResult {
    valid: boolean;
    errors: ValidationError[];
}
/**
 * Validate tool entry for registration.
 * Pattern: accumulate errors → reject if any error exists.
 */
export declare function validateToolEntry(params: ValidatableParams, registry: RegistryLike): ValidationResult;
/**
 * Validate tool update params.
 * Same rules as create, but no duplicate check (updating existing tool).
 */
export declare function validateUpdateEntry(params: ValidatableParams, existing: ValidatableParams): ValidationResult;
/**
 * Format validation errors as user-readable string.
 */
export declare function formatValidationErrors(errors: ValidationError[]): string;
export {};
//# sourceMappingURL=validator.d.ts.map