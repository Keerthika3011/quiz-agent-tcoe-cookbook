let questionBank = [];
let availableDocuments = [];
let questions = [];
let currentIndex = 0;
let score = 0;
let selectedAnswer = null;
let userAnswers = [];

const QUIZ_SIZE = 25;

const startScreen = document.getElementById("start-screen");
const quizScreen = document.getElementById("quiz-screen");
const resultScreen = document.getElementById("result-screen");

const startBtn = document.getElementById("start-btn");
const nextBtn = document.getElementById("next-btn");
const restartBtn = document.getElementById("restart-btn");

const progress = document.getElementById("progress");
const scorePreview = document.getElementById("score-preview");
const questionText = document.getElementById("question-text");
const optionsContainer = document.getElementById("options");
const finalScore = document.getElementById("final-score");
const report = document.getElementById("report");
const topicChart = document.getElementById("topic-chart");
const documentFilters = document.getElementById("document-filters");

function shuffleArray(array) {
  return [...array].sort(() => Math.random() - 0.5);
}

function showScreen(screen) {
  startScreen.classList.add("hidden");
  quizScreen.classList.add("hidden");
  resultScreen.classList.add("hidden");
  screen.classList.remove("hidden");
}

function getDisplayName(documentName) {
  return documentName
    .replace(/\.(docx|pdf|xlsx|xls)$/i, "")
    .replace(/_/g, " ");
}

async function loadQuestionBank() {
  const response = await fetch(`quiz_output.json?v=${Date.now()}`);

  if (!response.ok) {
    throw new Error("Could not load quiz_output.json. Run python main.py first.");
  }

  const data = await response.json();

  if (!data.questions || !Array.isArray(data.questions)) {
    throw new Error("quiz_output.json does not contain a valid questions array.");
  }

  questionBank = data.questions;
  availableDocuments = [...new Set(questionBank.map((q) => q.document_name))];

  renderDocumentFilters();
}

function renderDocumentFilters() {
  documentFilters.innerHTML = "";

  const allOption = document.createElement("label");
  allOption.className = "filter-option";
  allOption.innerHTML = `
    <input type="checkbox" id="filter-all" checked>
    <span>All documents</span>
  `;
  documentFilters.appendChild(allOption);

  availableDocuments.forEach((documentName) => {
    const label = document.createElement("label");
    label.className = "filter-option";

    label.innerHTML = `
      <input type="checkbox" class="document-filter" value="${documentName}">
      <span>${getDisplayName(documentName)}</span>
    `;

    documentFilters.appendChild(label);
  });

  const allCheckbox = document.getElementById("filter-all");
  const documentCheckboxes = document.querySelectorAll(".document-filter");

  allCheckbox.addEventListener("change", () => {
    if (allCheckbox.checked) {
      documentCheckboxes.forEach((checkbox) => {
        checkbox.checked = false;
      });
    }
  });

  documentCheckboxes.forEach((checkbox) => {
    checkbox.addEventListener("change", () => {
      const anyChecked = [...documentCheckboxes].some((item) => item.checked);
      allCheckbox.checked = !anyChecked;
    });
  });
}

function getSelectedDocuments() {
  const allCheckbox = document.getElementById("filter-all");

  if (!allCheckbox) {
    return availableDocuments;
  }

  if (allCheckbox.checked) {
    return availableDocuments;
  }

  return [...document.querySelectorAll(".document-filter:checked")].map(
    (checkbox) => checkbox.value
  );
}

async function loadQuiz() {
  if (questionBank.length === 0) {
    await loadQuestionBank();
  }

  const selectedDocuments = getSelectedDocuments();

  if (selectedDocuments.length === 0) {
    throw new Error("Please select at least one document.");
  }

  const filteredQuestions = questionBank.filter((question) =>
    selectedDocuments.includes(question.document_name)
  );

  const groupedByDocument = {};

  filteredQuestions.forEach((question) => {
    const documentName = question.document_name || "Unknown Document";

    if (!groupedByDocument[documentName]) {
      groupedByDocument[documentName] = [];
    }

    groupedByDocument[documentName].push(question);
  });

  let selectedQuestions = [];

  Object.values(groupedByDocument).forEach((documentQuestions) => {
    const shuffledDocumentQuestions = shuffleArray(documentQuestions);

    if (shuffledDocumentQuestions.length > 0) {
      selectedQuestions.push(shuffledDocumentQuestions[0]);
    }
  });

  const selectedQuestionKeys = new Set(
    selectedQuestions.map((q) => `${q.document_name}-${q.question}`)
  );

  const remainingQuestions = shuffleArray(
    filteredQuestions.filter((q) => {
      const key = `${q.document_name}-${q.question}`;
      return !selectedQuestionKeys.has(key);
    })
  );

  const remainingSlots = QUIZ_SIZE - selectedQuestions.length;

  selectedQuestions = selectedQuestions.concat(
    remainingQuestions.slice(0, remainingSlots)
  );

  selectedQuestions = shuffleArray(selectedQuestions);

  if (selectedQuestions.length < QUIZ_SIZE) {
    throw new Error(
      `Only ${selectedQuestions.length} questions available for selected document(s). Generate at least ${QUIZ_SIZE} questions per document.`
    );
  }

  questions = selectedQuestions.map((q) => ({
    ...q,
    options: shuffleArray(q.options || [])
  }));
}

function renderQuestion() {
  const q = questions[currentIndex];

  selectedAnswer = null;
  nextBtn.disabled = true;

  progress.textContent = `Question ${currentIndex + 1} of ${questions.length}`;
  scorePreview.textContent = `Score: ${score}`;
  questionText.textContent = q.question;

  optionsContainer.innerHTML = "";

  q.options.forEach((option) => {
    const button = document.createElement("button");
    button.className = "option";
    button.textContent = option;

    button.addEventListener("click", () => {
      selectedAnswer = option;

      document.querySelectorAll(".option").forEach((btn) => {
        btn.classList.remove("selected");
      });

      button.classList.add("selected");
      nextBtn.disabled = false;
    });

    optionsContainer.appendChild(button);
  });

  nextBtn.textContent =
    currentIndex === questions.length - 1 ? "Finish Quiz" : "Next";
}

function submitAnswer() {
  const q = questions[currentIndex];
  const isCorrect = selectedAnswer === q.correct_answer;

  if (isCorrect) {
    score += 1;
  }

  userAnswers.push({
    documentName: q.document_name,
    questionType: q.question_type || "knowledge",
    question: q.question,
    selectedAnswer,
    correctAnswer: q.correct_answer,
    explanation: q.explanation,
    source: q.source,
    isCorrect
  });

  currentIndex += 1;

  if (currentIndex < questions.length) {
    renderQuestion();
  } else {
    renderResult();
  }
}

function getTopicName(source, documentName) {
  if (source) {
    return source.replace(/\(.*?\)/g, "").trim();
  }

  return documentName || "Unknown Topic";
}

function renderTopicChart() {
  const topicStats = {};

  userAnswers.forEach((answer) => {
    const topic = getTopicName(answer.source, answer.documentName);

    if (!topicStats[topic]) {
      topicStats[topic] = {
        correct: 0,
        total: 0
      };
    }

    topicStats[topic].total += 1;

    if (answer.isCorrect) {
      topicStats[topic].correct += 1;
    }
  });

  const topics = Object.entries(topicStats).sort((a, b) => {
    const percentA = a[1].correct / a[1].total;
    const percentB = b[1].correct / b[1].total;
    return percentA - percentB;
  });

  topicChart.innerHTML = "";

  topics.forEach(([topic, stat]) => {
    const percentage = Math.round((stat.correct / stat.total) * 100);

    let barClass = "bar-low";
    let suggestion = "Needs more revision";

    if (percentage >= 80) {
      barClass = "bar-good";
      suggestion = "Strong topic";
    } else if (percentage >= 50) {
      barClass = "bar-average";
      suggestion = "Moderate understanding";
    }

    const row = document.createElement("div");
    row.className = "topic-row";

    row.innerHTML = `
      <div class="topic-header">
        <span>${topic}</span>
        <span class="topic-score">${stat.correct}/${stat.total} - ${percentage}%</span>
      </div>
      <div class="bar-bg">
        <div class="bar-fill ${barClass}" style="width: ${percentage}%"></div>
      </div>
      <div class="topic-suggestion">${suggestion}</div>
    `;

    topicChart.appendChild(row);
  });
}

function renderResult() {
  showScreen(resultScreen);

  finalScore.textContent = `Your Score: ${score} / ${questions.length}`;
  renderTopicChart();

  report.innerHTML = "";

  userAnswers.forEach((item, index) => {
    const div = document.createElement("div");
    div.className = "report-item";

    div.innerHTML = `
      <h3>Question ${index + 1}</h3>
      <p><strong>Document:</strong> ${item.documentName || "Unknown"}</p>
      <p><strong>Type:</strong> ${item.questionType}</p>
      <p>${item.question}</p>
      <p class="${item.isCorrect ? "correct" : "wrong"}">
        ${item.isCorrect ? "Correct" : "Wrong"}
      </p>
      <p><strong>Your answer:</strong> ${item.selectedAnswer}</p>
      <p><strong>Correct answer:</strong> ${item.correctAnswer}</p>
      <p><strong>Explanation:</strong> ${item.explanation}</p>
      <p class="source"><strong>Source:</strong> ${item.source}</p>
    `;

    report.appendChild(div);
  });

  window.scrollTo(0, 0);
}

async function startQuiz() {
  await loadQuiz();

  currentIndex = 0;
  score = 0;
  selectedAnswer = null;
  userAnswers = [];

  showScreen(quizScreen);
  renderQuestion();
  window.scrollTo(0, 0);
}

startBtn.addEventListener("click", async () => {
  try {
    startBtn.disabled = true;
    startBtn.textContent = "Loading...";

    await startQuiz();
  } catch (error) {
    alert(error.message);
    console.error(error);
  } finally {
    startBtn.disabled = false;
    startBtn.textContent = "Start Quiz";
  }
});

nextBtn.addEventListener("click", submitAnswer);

restartBtn.addEventListener("click", () => {
  currentIndex = 0;
  score = 0;
  selectedAnswer = null;
  userAnswers = [];

  showScreen(startScreen);
  window.scrollTo(0, 0);
});

loadQuestionBank().catch((error) => {
  alert(error.message);
  console.error(error);
});