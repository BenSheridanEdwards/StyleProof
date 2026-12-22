import { test } from 'node:test';
import assert from 'node:assert/strict';
import { colorNameIfClose } from '../dist/describe.js';

// QA1-03: a colour word is the main claim of a change line, so it must be genuinely close.
test('a colour is named only when its nearest named colour is genuinely close', () => {
  for (const [value, name] of [
    ['rgb(30, 60, 120)', 'dark indigo'],
    ['rgb(150, 30, 60)', 'dark red'],
    ['rgb(200, 40, 40)', 'red'],
    ['rgb(250, 160, 0)', 'amber'],
    ['rgb(20, 184, 166)', 'teal'],
    ['rgb(255, 255, 255)', 'white'],
    ['rgb(0, 0, 0)', 'black'],
    ['rgb(156, 163, 175)', 'gray'],
    // #1611: a deep orange read as red, so an orange that darkened read "orange to red".
    ['rgb(180, 83, 9)', 'orange'],
    ['rgb(194, 65, 12)', 'orange'],
    ['rgb(185, 28, 28)', 'red'],
    ['rgb(153, 27, 27)', 'dark red'],
    ['rgb(127, 29, 29)', 'dark red'],
  ]) {
    assert.equal(colorNameIfClose(value), name, value);
  }
  for (const value of [
    'rgb(165, 243, 252)', // light cyan: the nearest palette word is "white"
    'rgb(0, 160, 80)', // green: the nearest palette word is "teal"
    'rgb(200, 200, 200)', // light gray (#c8c8c8): the nearest neutral is "white" (RV11-14)
    'rgb(230, 230, 230)', // very light gray (#e6e6e6): not white
    'rgb(28, 28, 28)', // near black, but not black
  ]) {
    assert.equal(colorNameIfClose(value), null, value);
  }
});
