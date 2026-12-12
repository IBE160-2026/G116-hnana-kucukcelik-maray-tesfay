// The Norwegian texts of Document Q&A (Story 6.1 + 6.2, spec 6 Standardvalg
// 7.1, UX-DR18). Pure: no Supabase, Next.js or AI imports, so client
// components can use them.
import { DAILY_QA_CAP } from "./cap";

export const QA_TITLE = "Spør dokumentet";
export const QA_SUBMIT = "Spør";
export const QA_LABEL = "Ditt spørsmål";
export const QA_LOADING = "Leter i dokumentet …";
export const QA_SLOW = "Dette tar litt lenger tid enn vanlig.";
export const QA_YOU = "Du";
export const QA_EMPTY = "Still et spørsmål om dokumentet. Svaret bygger bare på teksten i dokumentet, med kilde.";

export const MESSAGE_QA_CAPPED = `Du har stilt ${DAILY_QA_CAP} spørsmål i dag, som er grensen. Prøv igjen i morgen.`;
export const MESSAGE_QA_TIMEOUT = "Det tok for lang tid å finne svaret. Prøv igjen.";
export const MESSAGE_QA_BUSY = "KI-tjenesten er opptatt akkurat nå. Prøv igjen om litt.";
export const MESSAGE_GENERIC = "Noe gikk galt. Prøv igjen.";
export const MESSAGE_SESSION_GONE = "Du må logge inn på nytt.";
export const MESSAGE_DOCUMENT_NOT_FOUND = "Fant ikke dokumentet.";
export const MESSAGE_QUESTION_EMPTY = "Skriv et spørsmål først.";
