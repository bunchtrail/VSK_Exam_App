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

const EXAMS = [vvk2018, zis, cvExam, residualModule5];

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
