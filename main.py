import json
import os
import re
import shutil
from pathlib import Path

from docx import Document
from dotenv import load_dotenv
from anthropic import Anthropic
from pypdf import PdfReader
from openpyxl import load_workbook

load_dotenv()

DATA_DIR = "data"
QUESTION_BANK_SIZE = 150
QUIZ_SIZE = 25
MAX_CHARS_PER_DOCUMENT = 45000

SUPPORTED_EXTENSIONS = {".docx", ".pdf", ".xlsx", ".xls"}


def parse_docx(file_path):
    doc = Document(file_path)
    text_parts = []

    for para in doc.paragraphs:
        text = para.text.strip()
        if text:
            text_parts.append(text)

    for table in doc.tables:
        for row in table.rows:
            cells = [cell.text.strip() for cell in row.cells if cell.text.strip()]
            if cells:
                text_parts.append(" | ".join(cells))

    return "\n".join(text_parts)


def parse_pdf(file_path):
    reader = PdfReader(file_path)
    text_parts = []

    for page_number, page in enumerate(reader.pages, start=1):
        text = page.extract_text()
        if text:
            text_parts.append(f"\n--- Page {page_number} ---\n{text}")

    return "\n".join(text_parts)


def parse_xlsx(file_path):
    workbook = load_workbook(file_path, data_only=True)
    text_parts = []

    for sheet in workbook.worksheets:
        text_parts.append(f"\n--- Sheet: {sheet.title} ---")

        for row in sheet.iter_rows(values_only=True):
            values = [
                str(cell).strip()
                for cell in row
                if cell is not None and str(cell).strip()
            ]

            if values:
                text_parts.append(" | ".join(values))

    return "\n".join(text_parts)


def parse_xls(file_path):
    import xlrd

    workbook = xlrd.open_workbook(str(file_path))
    text_parts = []

    for sheet in workbook.sheets():
        text_parts.append(f"\n--- Sheet: {sheet.name} ---")

        for row_index in range(sheet.nrows):
            values = []

            for col_index in range(sheet.ncols):
                value = sheet.cell_value(row_index, col_index)

                if value not in ("", None):
                    values.append(str(value).strip())

            if values:
                text_parts.append(" | ".join(values))

    return "\n".join(text_parts)


def parse_document(file_path):
    suffix = file_path.suffix.lower()

    if suffix == ".docx":
        return parse_docx(file_path)

    if suffix == ".pdf":
        return parse_pdf(file_path)

    if suffix == ".xlsx":
        return parse_xlsx(file_path)

    if suffix == ".xls":
        return parse_xls(file_path)

    raise ValueError(f"Unsupported file type: {file_path.name}")


def clean_json(text):
    text = text.strip()

    if text.startswith("```"):
        text = re.sub(r"^```json\s*", "", text)
        text = re.sub(r"^```\s*", "", text)
        text = re.sub(r"\s*```$", "", text)

    start = text.find("{")
    end = text.rfind("}")

    if start == -1 or end == -1:
        raise ValueError("No JSON object found in Claude response")

    return text[start:end + 1]


def distribute_questions(total_questions, document_count):
    base = total_questions // document_count
    remainder = total_questions % document_count

    distribution = []

    for index in range(document_count):
        count = base + (1 if index < remainder else 0)
        distribution.append(count)

    return distribution


def generate_questions_for_document(client, document_name, document_text, question_count):
    document_text = document_text[:MAX_CHARS_PER_DOCUMENT]

    prompt = f"""
Create exactly {question_count} MCQ questions from this document.

Document name:
{document_name}

Important:
- At least 70% of the questions must be scenario-based.
- Scenario-based means the question should describe a realistic work situation and ask what the user should do, choose, validate, identify, or decide.
- Avoid simple definition-only questions unless needed.
- Questions should test practical understanding, not just memory.

Rules:
- Each question must have 4 options.
- Exactly one option must be correct.
- At least 70% of the questions must be scenario-based.
- All 4 options must be similar in length.
- Do not make the correct answer obviously longer or more detailed than the wrong answers.
- Wrong options must be realistic and equally detailed.
- Avoid one-word wrong options when the correct answer is a full sentence.
- Keep all options within a similar word range, ideally 8 to 18 words each.
- Questions must cover different sections/topics from this document.
- Do not repeat the same question idea.
- Include a short explanation.
- Include source heading/section/page/sheet where the answer was found.
- Every question must include document_name exactly as: {document_name}
- Add question_type as either "scenario" or "knowledge".
- Return only valid JSON.

JSON format:
{{
  "questions": [
    {{
      "document_name": "{document_name}",
      "question_type": "scenario",
      "question": "...",
      "options": ["...", "...", "...", "..."],
      "correct_answer": "...",
      "explanation": "...",
      "source": "..."
    }}
  ]
}}

Document content:
{document_text}
"""

    response = client.messages.create(
        model="claude-haiku-4-5-20251001",
        max_tokens=12000,
        messages=[{"role": "user", "content": prompt}]
    )

    text_output = ""

    for block in response.content:
        if getattr(block, "type", None) == "text":
            text_output += block.text

    if not text_output.strip():
        raise ValueError(f"Claude returned no text output for {document_name}")

    cleaned = clean_json(text_output)
    data = json.loads(cleaned)

    questions = data.get("questions", [])

    for question in questions:
        question["document_name"] = document_name

    return questions


def get_supported_files():
    data_path = Path(DATA_DIR)

    if not data_path.exists():
        raise FileNotFoundError(f"Data folder not found: {DATA_DIR}")

    files = []

    for file_path in data_path.iterdir():
        if file_path.is_file() and file_path.suffix.lower() in SUPPORTED_EXTENSIONS:
            files.append(file_path)

    files.sort(key=lambda path: path.name.lower())
    return files


if __name__ == "__main__":
    files = get_supported_files()

    if not files:
        raise ValueError("No supported documents found in data folder.")

    if len(files) > QUIZ_SIZE:
        raise ValueError("Quiz size must be at least the number of documents.")

    print(f"Found {len(files)} supported documents.")

    distribution = distribute_questions(QUESTION_BANK_SIZE, len(files))
    client = Anthropic(api_key=os.environ["CLAUDE_API_KEY"])

    all_questions = []
    documents_summary = []

    for file_path, question_count in zip(files, distribution):
        print(f"\nReading: {file_path.name}")

        document_text = parse_document(file_path)

        if not document_text.strip():
            print(f"Skipping empty document: {file_path.name}")
            continue

        print(f"Generating {question_count} questions for {file_path.name}")

        questions = generate_questions_for_document(
            client=client,
            document_name=file_path.name,
            document_text=document_text,
            question_count=question_count
        )

        print(f"Generated {len(questions)} questions from {file_path.name}")

        all_questions.extend(questions)

        documents_summary.append({
            "document_name": file_path.name,
            "requested_questions": question_count,
            "generated_questions": len(questions)
        })

    quiz_data = {
        "question_bank_size": len(all_questions),
        "quiz_size": QUIZ_SIZE,
        "documents": documents_summary,
        "questions": all_questions
    }

    print("\nTotal questions generated:", len(all_questions))

    if len(all_questions) < QUIZ_SIZE:
        raise ValueError("Not enough questions generated for the quiz.")

    with open("quiz_output.json", "w", encoding="utf-8") as f:
        json.dump(quiz_data, f, indent=2, ensure_ascii=False)

    os.makedirs("web", exist_ok=True)
    shutil.copyfile("quiz_output.json", "web/quiz_output.json")

    print("Quiz bank generated successfully.")
    print("Copied latest quiz_output.json to web/quiz_output.json")