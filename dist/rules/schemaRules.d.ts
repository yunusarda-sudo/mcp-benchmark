import { RuleDefinition } from './types.js';
/** `root` is the tool's inputSchema, needed to follow local `$ref`s. */
export declare function hasValidPropertyType(prop: any, root?: unknown): boolean;
export declare const rootTypeRule: RuleDefinition;
export declare const requiredFieldsRule: RuleDefinition;
export declare const propertyDetailsRule: RuleDefinition;
export declare const outputSchemaRule: RuleDefinition;
export declare const schemaRules: RuleDefinition[];
