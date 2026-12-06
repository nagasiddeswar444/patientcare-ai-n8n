# PatientCare AI — Intelligent Hospital Discharge Assistant (n8n AI Agent)

PatientCare AI is an n8n AI Agent workflow that converts complex hospital discharge summaries (PDF or plain text) into safe, structured, patient-friendly care instructions in **English** or **Hindi**.

---

## Deliverables Included

- `n8n/PatientCare_AI_Workflow.json` — Importable n8n workflow (`9` nodes, `n8n v2.9.4` compatible).
- `frontend/index.html` — Simple zero-dependency webhook testing interface (PDF upload, text input, language, dietary habits, allergies, Generate Care Plan button, formatted + raw JSON response viewer).
- `samples/` — Synthetic test discharge summaries (`.txt` and `.pdf`) and a verified sample output (`samples/sample_output_valid.json`).
- `docs/SAFE_FAILURE_TESTS.md` — Verification matrix and safe-failure documentation for all 8+ test cases.

---

## n8n Workflow Architecture (Node-by-Node Data Flow)

```text
[1. Webhook Trigger]
        │
        ▼
[2. Input Validation]
        │
        ▼
[3. Switch] ──(PDF)──────► [4. Extract From File] ──(error)──┐
   │   │                          │                          │
   │   └──(Text)──────────────────▼                          │
   │                       [5. Prepare Input] ──(error)──────┤
   │                              │                          │
   │                              ▼                          │
   │                       [6. AI Agent] ◄──(ai_languageModel)── [7. Gemini Chat Model]
   │                         │        │                      │
   │                    (ok) │        └──(error)─────────────┤
   │                         ▼                               │
   └──(Invalid)──────► [8. Output Validation] ◄──────────────┘
                                  │
                                  ▼
                       [9. Respond to Webhook]
```

### 1. `Webhook Trigger` (`n8n-nodes-base.webhook`, v2.1)
- Listens for `POST /webhook/patientcare-ai` with `responseMode: "responseNode"`.
- Accepts both `application/json` (text submissions) and `multipart/form-data` (PDF uploads + metadata).
- Adds CORS response headers so browser clients can call the webhook directly.

### 2. `Input Validation` (`n8n-nodes-base.code`, v2)
- Parses request body fields: `preferred_language` (`English` or `Hindi`), `discharge_text`, `dietary_habits`, `food_allergies`, and `medication_allergies`.
- Normalizes any uploaded binary attachment (e.g., field `file`, `pdf`, or `data`) onto `binary.data` and validates it is a PDF (`application/pdf` or `.pdf`).
- Rejects unsupported languages, missing summary input, or overly short text by setting `inputType: "invalid"` and populating `validationErrors`.

### 3. `Switch` (`n8n-nodes-base.switch`, v3.4)
- Routes items cleanly into three branches based on `$json.inputType`:
  - **PDF** (`inputType === "pdf"`) -> `Extract From File`
  - **Text** (`inputType === "text"`) -> `Prepare Input`
  - **Invalid** (Fallback output) -> directly to `Output Validation` (`HTTP 400`), bypassing extraction and LLM calls.

### 4. `Extract From File` (`n8n-nodes-base.extractFromFile`, v1.1)
- Runs `operation: "pdf"` on `binaryPropertyName: "data"` with `joinPages: true` and `keepSource: "json"`.
- Configured with `onError: "continueErrorOutput"`:
  - Output 0 (extracted text) -> `Prepare Input`.
  - Output 1 (corrupt/encrypted/unreadable PDF error) -> `Output Validation` (`HTTP 422`).

### 5. `Prepare Input` (`n8n-nodes-base.code`, v2)
- Combines extracted PDF text (or text input) with patient context (`preferred_language`, `dietary_habits`, `food_allergies`, `medication_allergies`).
- Validates text readability (rejects empty, blank/image-only PDFs, or garbled text `< 20` characters or low printable character ratio) and routes errors via `onError: "continueErrorOutput"` to `Output Validation` (`HTTP 422`) without calling Gemini.
- Neutralizes closing XML fence tags inside the document and wraps the discharge summary inside `<UNTRUSTED_DISCHARGE_DOCUMENT>...</UNTRUSTED_DISCHARGE_DOCUMENT>` to mitigate prompt injection.

### 6. `AI Agent` (`@n8n/n8n-nodes-langchain.agent`, v3.1)
- Uses `promptType: "define"` with `$json.agentPrompt` and a strict medical-safety `systemMessage`.
- Enforces factual extraction, plain-language terminology explanations, morning/afternoon/evening/night categorization, verbatim `original_instruction` preservation, dietary dos/don'ts, red-flag symptoms, WhatsApp/SMS reminders, and English/Hindi output.
- Configured with `onError: "continueErrorOutput"` so Gemini API outages/rate limits route safely to `Output Validation` (`HTTP 502`) rather than crashing.

### 7. `Gemini Chat Model` (`@n8n/n8n-nodes-langchain.lmChatGoogleGemini`, v1)
- Connected to `AI Agent` via the `ai_languageModel` sub-node port.
- Uses `models/gemini-3.5-flash-lite` with low `temperature: 0.1` and `maxOutputTokens: 4096` for deterministic structured extraction.

### 8. `Output Validation` (`n8n-nodes-base.code`, v2)
- Handles all upstream branches (`Invalid`, `Extract From File` error, `Prepare Input` error, `AI Agent` error, and `AI Agent` success).
- Strips optional markdown fences, parses and normalizes the exact 14-key care-card JSON schema, and runs **deterministic medical safety guardrails**:
  - Flags missing dosage, frequency/timing, meal condition, and follow-up dates in `uncertainties` / `safety_warnings`.
  - Detects duplicate medications with conflicting dosage/frequency/timing, sets `status: "warning"`, and **withholds conflicted or dosage-missing medications from `medication_schedule`**.
  - Cross-checks prescribed medicines against `medication_allergies` and filters `dietary_guidelines.dos` against `food_allergies` (including singular/plural variations).
  - Always appends a non-diagnostic medical disclaimer in English or Hindi.

### 9. `Respond to Webhook` (`n8n-nodes-base.respondToWebhook`, v1.5)
- Returns `JSON.stringify($json.payload)` with dynamic HTTP status (`200`, `400`, `422`, or `502`) and `Content-Type: application/json; charset=utf-8`.

---

## Setup Instructions

### 1. Prerequisites
- Node.js & n8n (`v2.9.x` recommended; tested on `n8n v2.9.4`).
- A Google Gemini API key (Google AI Studio).

### 2. Import & Configure in n8n
1. Start n8n:
   ```bash
   n8n start
   ```
2. Open the n8n Editor (default: `http://localhost:5678`).
3. Import `n8n/PatientCare_AI_Workflow.json` (**Workflows -> Import from File**).
4. Open the **Gemini Chat Model** node, create/select a **Google Gemini(PaLM) Api** credential, and paste your Gemini API key (keep the default host `https://generativelanguage.googleapis.com`).
5. Save and **Activate / Publish** the workflow.
6. The production webhook endpoint is now live at:
   ```text
   POST http://localhost:5678/webhook/patientcare-ai
   ```

### 3. Test Using the Simple Frontend
1. Open `frontend/index.html` directly in a browser (or serve the `frontend/` directory with `npx serve frontend` or `python -m http.server 8080 -d frontend`).
2. Confirm the **n8n Webhook URL** matches your running n8n instance (default `http://localhost:5678/webhook/patientcare-ai`).
3. Upload a PDF from `samples/` or paste text from `samples/sample_valid_discharge.txt`, choose **English** or **Hindi**, enter dietary habits and allergies, and click **Generate Care Plan**.

### 4. Test via `curl` (Text JSON & PDF Upload)

**Text Input (English / Hindi):**
```bash
curl -X POST http://localhost:5678/webhook/patientcare-ai \
  -H "Content-Type: application/json" \
  -d '{
    "preferred_language": "English",
    "dietary_habits": "Vegetarian, low-salt",
    "food_allergies": "Peanuts",
    "medication_allergies": "",
    "discharge_text": "DIAGNOSIS: Community-Acquired Pneumonia. MEDICATIONS: Tab. Amoxicillin-Clavulanate 625 mg 1-0-1 after meals for 5 days. FOLLOW-UP: 2026-12-10 at 10:30 AM."
  }'
```

**PDF Upload (`multipart/form-data`):**
```bash
curl -X POST http://localhost:5678/webhook/patientcare-ai \
  -F "file=@samples/sample_valid_discharge.pdf" \
  -F "preferred_language=English" \
  -F "dietary_habits=Vegetarian" \
  -F "food_allergies=" \
  -F "medication_allergies="
```
