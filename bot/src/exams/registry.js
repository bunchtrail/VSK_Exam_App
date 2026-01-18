// src/exams/registry.js
const vvk2018 = require('./vvk2018');
const zis = require('./zis');

const EXAMS = [vvk2018, zis];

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
