// UI text and safe Norwegian messages for editing and deleting single
// material items (Story 4.1 + 4.2, spec-4 section 5). Pure: no Supabase or
// Next.js imports, so the Server Actions, the client components and the
// tests can all use it.

export const MATERIAL_EDIT_TEXT = {
  edit: "Rediger",
  delete: "Slett",
  save: "Lagre",
  cancel: "Avbryt",
  /** Next to the disabled "Rediger" of an answered Question (Decision 12). */
  answeredHint: "Besvart — kan ikke redigeres",
  /** text-xs muted next to the badge of an edited item (FR28, UX-DR16). */
  editedByYou: "Redigert av deg",
  /** While the Question dialog loads its values (not in section 5). */
  loading: "Laster …",
  deleteTitle: "Slette dette elementet?",
  deleteDescription: "Dette fjerner det permanent. Handlingen kan ikke angres.",
} as const;

export const DIALOG_TITLES = {
  summaryPoint: "Rediger sammendragspunkt",
  keyConcept: "Rediger nøkkelbegrep",
  flashcard: "Rediger kort",
  question: "Rediger spørsmål",
} as const;

export const FIELD_LABELS = {
  text: "Tekst",
  term: "Begrep",
  definition: "Forklaring",
  front: "Forside",
  back: "Bakside",
  question: "Spørsmål",
  options: "Svaralternativer",
  correctOption: "Riktig svar",
  explanation: "Forklaring",
  modelAnswer: "Fasitsvar",
} as const;

/** The label of option `index` (0–3) of a multiple-choice Question (not in section 5). */
export function optionLabel(index: number): string {
  return `Alternativ ${index + 1}`;
}

/** The max lengths of spec-4 section 1, as maxLength on the fields. */
export const FIELD_MAX = {
  text: 4000,
  term: 200,
  definition: 1000,
  front: 500,
  back: 2000,
  question: 1000,
  option: 500,
  explanation: 2000,
  modelAnswer: 2000,
} as const;

/** 23505: the same normalised term or Question text elsewhere in the Document. */
export const MESSAGE_DUPLICATE = "Dette finnes allerede i dokumentet.";
/** 55000: the Question got an answer (another tab) before "Lagre". */
export const MESSAGE_ANSWERED = "Spørsmålet er besvart og kan ikke lenger redigeres.";
/** 28000, P0002, other 22023, network: also a delete that removed nothing. */
export const MESSAGE_SAVE_FAILED = "Kunne ikke lagre. Prøv igjen.";
/** The Question dialog could not load its values (not in section 5). */
export const MESSAGE_LOAD_FAILED = "Kunne ikke hente spørsmålet. Prøv igjen.";

/** The inline message for a failed edit RPC, by SQLSTATE. */
export function editErrorMessage(code: string | undefined): string {
  switch (code) {
    case "23505":
      return MESSAGE_DUPLICATE;
    case "55000":
      return MESSAGE_ANSWERED;
    default:
      return MESSAGE_SAVE_FAILED;
  }
}
