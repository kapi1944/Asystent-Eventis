const test = require("node:test");
const assert = require("node:assert/strict");
const { rozpoznajKontoEventis } = require("../shared/organizator-eventis.js");
const { DEFAULT_SETTINGS } = require("../shared/config.js");

test("pełna nazwa IIST w tytule strony rozpoznaje konto IIST", () => {
  assert.equal(rozpoznajKontoEventis("Międzynarodowy Instytut Szkoleń Specjalistycznych - Eventis\nZarządzanie wydarzeniami", DEFAULT_SETTINGS), "IIST");
});

test("nazwa SEMPER rozpoznaje konto SEMPER", () => {
  assert.equal(rozpoznajKontoEventis("Centrum Szkoleniowe SEMPER\nZarządzanie wydarzeniami", DEFAULT_SETTINGS), "SEMPER");
});

test("brak znaczników wraca do domyślnej organizacji", () => {
  assert.equal(rozpoznajKontoEventis("Zarządzanie wydarzeniami", DEFAULT_SETTINGS), "SEMPER");
  assert.equal(rozpoznajKontoEventis("Zarządzanie wydarzeniami", {...DEFAULT_SETTINGS, defaultOrganization:"IIST"}), "IIST");
});

test("znacznik konta z ustawień ma pierwszeństwo i pasuje tylko do całych słów", () => {
  const ustawienia = {...DEFAULT_SETTINGS, iistAccountMarker:"biuro@iist-test.pl"};
  assert.equal(rozpoznajKontoEventis("zalogowano: biuro@iist-test.pl", ustawienia), "IIST");
  assert.equal(rozpoznajKontoEventis("Semperfi", {...DEFAULT_SETTINGS, defaultOrganization:"IIST"}), "IIST");
});
