import type { Messages } from "./types.ts";
import type { Language } from "@tinyburg/shared-ui/Internationalization";

import { de } from "./de.ts";
import { en } from "./en.ts";
import { es } from "./es.ts";
import { fr } from "./fr.ts";

const byLanguage: Record<Language, Messages> = { de, en, es, fr };

/** The copy for a language. */
export const messagesFor = (language: Language): Messages => byLanguage[language];

export * from "./types.ts";
