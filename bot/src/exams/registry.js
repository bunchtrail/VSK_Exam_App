// src/exams/registry.js
const vvk2018 = require('./vvk2018');
const zis = require('./zis');
const cvExam = require('./cvExam');
const { loadQuestions } = require('../dataLoader');

const residualModule5 = {
  id: 'residual-module-5',
  title: 'остаточные знания 5 модуль',
  loadQuestions: () => loadQuestions('residual-module-5-data.js', '__RESIDUAL_MODULE_5'),
};

const buildingMaterialsTickets = {
  id: 'building-materials-tickets',
  title: 'Строительные материалы (билеты)',
  loadQuestions: () =>
    loadQuestions('building-materials-tickets-data.js', '__BUILDING_MATERIALS_TICKETS'),
};

const buildingMaterialsTests = {
  id: 'building-materials-tests',
  title: 'Строительные материалы (тесты)',
  loadQuestions: () =>
    loadQuestions('building-materials-tests-data.js', '__BUILDING_MATERIALS_TESTS'),
};

const EXAMS = [
  vvk2018,
  zis,
  cvExam,
  residualModule5,
  buildingMaterialsTickets,
  buildingMaterialsTests,
];

function listExams() {
  return EXAMS.map(({ id, title }) => ({ id, title }));
}

function getExamById(id) {
  return EXAMS.find((e) => e.id === id) || null;
}

function getDefaultExam() {
  return EXAMS[0] || null;
}

module.exports = {
  EXAMS,
  listExams,
  getExamById,
  getDefaultExam,
};
