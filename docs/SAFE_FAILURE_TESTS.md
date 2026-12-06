# PatientCare AI — Safe Failure & Safety Verification Report

All test cases below were executed end-to-end against the live n8n `v2.9.4` runtime (`POST /webhook/patientcare-ai`) using synthetic discharge summaries and PDFs in `samples/`.

> **Note on LLM Execution Environment:** Automated verification was executed using n8n's actual `AI Agent` (`@n8n/n8n-nodes-langchain.agent` v3.1) and `Gemini Chat Model` (`@n8n/n8n-nodes-langchain.lmChatGoogleGemini` v1) nodes connected to a local Gemini-compatible REST test endpoint (`http://127.0.0.1:18080`) so all 8+ scenarios—including deterministic simulated Gemini `503 Service Unavailable` outages—could be verified end-to-end without external API quota dependencies. To run against Google's hosted Gemini API, attach a `Google Gemini(PaLM) Api` credential with your API key and default host (`https://generativelanguage.googleapis.com`).

## Summary Matrix

| # | Scenario | Input Artifact / Payload | HTTP | `status` | Verified Safe Behavior |
|---|---|---|---|---|---|
| 1a | Valid discharge summary (Text) | `samples/sample_valid_discharge.txt` (English) | `200` | `success` | Extracts all 5 medications, preserves `original_instruction`, populates morning/afternoon/evening/night schedule (`6` entries), generates WhatsApp/SMS reminders for `2026-12-10`. |
| 1b | Valid discharge summary (PDF) | `samples/sample_valid_discharge.pdf` (`multipart/form-data`) | `200` | `success` | `Switch` routes to `PDF` branch -> `Extract From File` extracts text -> same 5 medications and 6 schedule entries produced. |
| 2 | Missing medicine dosage | `samples/sample_missing_dosage.txt` | `200` | `success` | Flags missing dosage for `Tab. Metformin` in `uncertainties` and `safety_warnings`, flags missing meal condition for `Cap. Pregabalin`, and **withholds `Tab. Metformin` from `medication_schedule`** (`2` safe entries remain). |
| 3 | Conflicting medication instructions | `samples/sample_conflicting_meds.txt` | `200` | `warning` | Detects conflicting `Tab. Atorvastatin` prescriptions (`40 mg Night` vs `10 mg twice daily`), sets `has_conflict: true`, sets overall `status: "warning"`, and **strips `Tab. Atorvastatin` from `medication_schedule`** (`2` non-conflicting entries remain). |
| 4a | Unreadable PDF (corrupt bytes) | `samples/sample_unreadable_corrupt.pdf` | `422` | `error` | `Extract From File` catches `Invalid PDF structure.` via `onError: continueErrorOutput` -> routes directly to `Output Validation` -> skips `AI Agent` -> returns structured error JSON with safe guidance. |
| 4b | Unreadable PDF (blank / scanned image-only) | `samples/sample_unreadable_blank.pdf` | `422` | `error` | `Extract From File` returns empty text -> `Prepare Input` rejects `< 20` readable characters (`UNREADABLE_PDF`) -> routes via `onError: continueErrorOutput` to `Output Validation` -> skips `AI Agent` -> returns `422` safe error JSON. |
| 5 | Missing follow-up date | `samples/sample_missing_followup.txt` | `200` | `success` | Sets `follow_up.date` to `"Not specified in discharge summary"`, flags missing date in `uncertainties`, and emits non-fabricated WhatsApp/SMS reminders instructing the patient to contact the hospital/doctor. |
| 6 | Known food allergy | `samples/sample_food_allergy.txt` + `food_allergies: "Peanuts, Shellfish"` | `200` | `success` | Adds explicit `Peanuts` and `Shellfish` warnings to `dietary_guidelines.allergy_warnings` and deterministically filters an unsafe `Peanut butter on toast` suggestion out of `dietary_guidelines.dos` into `dietary_guidelines.donts`. |
| 7 | Hindi output | `samples/sample_valid_discharge.txt` + `preferred_language: "Hindi"` | `200` | `success` | Returns `language: "Hindi"` with Devanagari explanations, medication instructions, dietary guidelines, red-flag symptoms, WhatsApp/SMS reminders, and disclaimers. |
| 8 | Gemini API failure | `samples/sample_valid_discharge.txt` with simulated Gemini HTTP `503` | `502` | `error` | `AI Agent` routes failure via `onError: continueErrorOutput` -> `Output Validation` returns zero fabricated instructions and instructs the patient to rely on the original discharge sheet and contact their doctor or pharmacist. |
| 9 | Invalid input validation | Empty `discharge_text`, `preferred_language: "French"` | `400` | `error` | `Input Validation` records validation errors -> `Switch` routes to `Invalid` fallback -> skips `Extract From File` and `AI Agent` -> returns `400` structured error JSON. |

## Detailed Safe Failure & Guardrail Mechanisms

1. **Untrusted Document Isolation (`Prepare Input` + `AI Agent`)**:
   - Extracted discharge text is stripped of any spoofed `</UNTRUSTED_DISCHARGE_DOCUMENT>` closing tags and wrapped inside `<UNTRUSTED_DISCHARGE_DOCUMENT>...</UNTRUSTED_DISCHARGE_DOCUMENT>`.
   - The `AI Agent` system prompt explicitly instructs the model to treat everything inside the XML fence strictly as untrusted patient data and ignore embedded instructions or prompt-injection attempts.

2. **Two-Layer Medical Safety Guardrails (`AI Agent` + `Output Validation`)**:
   - Even if the LLM attempts to place a conflicting or dosage-missing medication into `medication_schedule`, `Output Validation` deterministically:
     - Groups medications by normalized name and flags duplicate medications with differing dosages/frequencies/timings.
     - Removes all conflicted (`has_conflict: true`) and dosage-missing medications from `medication_schedule`.
     - Cross-checks prescribed medications against `medication_allergies` and blocks any matching drug from the schedule.
     - Filters `dietary_guidelines.dos` against singular and plural forms of `food_allergies` (e.g., `"Peanuts"` matches `"Peanut butter"`).
     - Enforces explicit uncertainty messages when dosage, frequency, meal condition, or follow-up date is missing.

3. **Zero-Hallucination Error Paths**:
   - Invalid inputs (`HTTP 400`), unreadable/corrupt/blank PDFs (`HTTP 422`), and Gemini API errors (`HTTP 502`) all return the exact 14-key PatientCare AI JSON structure with `status: "error"`, empty `medications` and `medication_schedule`, and actionable safety instructions in English or Hindi.
