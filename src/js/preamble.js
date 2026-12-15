(function (root) {
  'use strict';

  var VERSION = '1.1.0';

  // Capture clean HTML shell immediately before any DOM manipulation
  var INITIAL_SHELL_HTML = '';
  if (typeof document !== 'undefined' && document.documentElement) {
    INITIAL_SHELL_HTML = '<!DOCTYPE html>\n' + document.documentElement.outerHTML.replace(
      /<script id="embedded-diff-data" type="application\/json">[\s\S]*?<\/script>/i,
      function () {
        return '<script id="embedded-diff-data" type="application/json">null<' + '/script>';
      }
    );
  }

