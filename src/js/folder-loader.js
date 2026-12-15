  /* ========================================================================
   * 3. FOLDER LOADER (1-Folder Bundle Detection + Comparison + Browser IO)
   * ======================================================================== */
  var FolderLoader = (function () {
    var BEFORE_ALIASES = ['antes', 'before', 'old', 'v1', 'anterior'];
    var AFTER_ALIASES = ['despues', 'after', 'new', 'v2', 'nuevo', 'nueva'];
    var FEEDBACK_ALIASES = ['feedback', 'comentarios', 'comments', 'reviews'];

    var IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|ico|svg)$/i;
    var IMAGE_MIME_MAP = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      bmp: 'image/bmp',
      ico: 'image/x-icon',
      svg: 'image/svg+xml'
    };
    var BINARY_EXT_RE = /\.(svgz|pdf|zip|rar|7z|tar|gz|exe|dll|so|dylib|bin|docx|xlsx|pptx|odt|ods|mp3|mp4|wav|avi|mov|woff|woff2|ttf|eot)$/i;
    var MARKDOWN_EXT_RE = /\.(md|markdown|mdx)$/i;
    var TEXT_EXT_RE = /\.(md|markdown|mdx|txt|csv|tsv|json|yml|yaml|xml|html|htm|css|js|mjs|ts|ini|conf|log|cmd|sh|ps1)$/i;

    function normalizePath(p) {
      return String(p || '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
    }

    function stripAccents(s) {
      return String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    }

    function isIgnoredPath(path) {
      var norm = normalizePath(path);
      var parts = norm.split('/');
      for (var i = 0; i < parts.length; i++) {
        var seg = parts[i].toLowerCase();
        if (seg === '.git' || seg === '.github' || seg === 'node_modules' || seg === '.ds_store' || seg === 'thumbs.db' || seg === 'desktop.ini') {
          return true;
        }
      }
      return BINARY_EXT_RE.test(norm);
    }

    function isBinaryContent(str) {
      return typeof str === 'string' && str.indexOf('\u0000') !== -1;
    }

    function isMarkdownFile(path) {
      return MARKDOWN_EXT_RE.test(path);
    }

    function isImageFile(path) {
      return IMAGE_EXT_RE.test(String(path || ''));
    }

    function imageMimeForPath(path) {
      var m = String(path || '').toLowerCase().match(/\.([a-z0-9]+)$/);
      return (m && IMAGE_MIME_MAP[m[1]]) || 'application/octet-stream';
    }

    function readFileAsDataUrl(file, relPath) {
      return new Promise(function (resolve) {
        if (typeof FileReader !== 'function') {
          resolve(null);
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          var res = typeof reader.result === 'string' ? reader.result : '';
          if (!res) { resolve(null); return; }
          if (res.indexOf('data:application/octet-stream;') === 0 || res.indexOf('data:;base64,') === 0) {
            var mime = imageMimeForPath(relPath);
            var commaIdx = res.indexOf(',');
            if (commaIdx !== -1) {
              res = 'data:' + mime + ';base64,' + res.slice(commaIdx + 1);
            }
          }
          resolve(res);
        };
        reader.onerror = function () { resolve(null); };
        reader.readAsDataURL(file);
      });
    }

    function isSupportedTextFile(path) {
      return TEXT_EXT_RE.test(path);
    }

    function classifyBundleEntries(entries) {
      var cleaned = [];
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        var p = normalizePath(e.relativePath);
        if (!p || isIgnoredPath(p)) continue;
        cleaned.push({
          relativePath: p,
          text: e.text,
          isAsset: Boolean(e.isAsset),
          dataUrl: e.dataUrl || null
        });
      }

      // Detect if all entries share a common root folder prefix (typical of webkitdirectory / drag-drop)
      var rootName = '';
      if (cleaned.length > 0) {
        var firstParts = cleaned[0].relativePath.split('/');
        if (firstParts.length > 1) {
          var candidate = firstParts[0];
          var candLower = stripAccents(candidate);
          var isDirectSpecial =
            BEFORE_ALIASES.indexOf(candLower) !== -1 ||
            AFTER_ALIASES.indexOf(candLower) !== -1 ||
            FEEDBACK_ALIASES.indexOf(candLower) !== -1;

          if (!isDirectSpecial) {
            var allShare = cleaned.every(function (item) {
              return item.relativePath.indexOf(candidate + '/') === 0;
            });
            if (allShare) {
              rootName = candidate;
              cleaned = cleaned.map(function (item) {
                return {
                  relativePath: item.relativePath.slice(candidate.length + 1),
                  text: item.text,
                  isAsset: item.isAsset,
                  dataUrl: item.dataUrl
                };
              });
            }
          }
        }
      }

      var beforeMap = Object.create(null);
      var afterMap = Object.create(null);
      var beforeAssets = Object.create(null);
      var afterAssets = Object.create(null);
      var sharedAssets = Object.create(null);
      var feedbackJsonEntries = [];
      var beforeLabel = 'antes';
      var afterLabel = 'despues';
      var feedbackFolderName = null;

      for (var k = 0; k < cleaned.length; k++) {
        var item = cleaned[k];
        var slashIdx = item.relativePath.indexOf('/');
        if (slashIdx === -1) {
          if (item.isAsset && item.dataUrl) {
            sharedAssets[item.relativePath] = item.dataUrl;
          }
          continue; // Ignore root-level text files like comparador.html, README.md, .cmd
        }
        var topFolder = item.relativePath.slice(0, slashIdx);
        var restPath = item.relativePath.slice(slashIdx + 1);
        if (!restPath) continue;

        var topKey = stripAccents(topFolder);
        if (BEFORE_ALIASES.indexOf(topKey) !== -1) {
          beforeLabel = topFolder;
          if (item.isAsset && item.dataUrl) {
            beforeAssets[restPath] = item.dataUrl;
          } else if (!isBinaryContent(item.text) && isSupportedTextFile(restPath)) {
            beforeMap[restPath] = item.text;
          }
        } else if (AFTER_ALIASES.indexOf(topKey) !== -1) {
          afterLabel = topFolder;
          if (item.isAsset && item.dataUrl) {
            afterAssets[restPath] = item.dataUrl;
          } else if (!isBinaryContent(item.text) && isSupportedTextFile(restPath)) {
            afterMap[restPath] = item.text;
          }
        } else if (FEEDBACK_ALIASES.indexOf(topKey) !== -1) {
          feedbackFolderName = topFolder;
          if (/\.json$/i.test(restPath) && !isBinaryContent(item.text)) {
            feedbackJsonEntries.push({ filename: restPath, rawText: item.text });
          }
        } else if (item.isAsset && item.dataUrl) {
          sharedAssets[item.relativePath] = item.dataUrl;
        }
      }

      return {
        rootName: rootName,
        beforeLabel: beforeLabel,
        afterLabel: afterLabel,
        feedbackFolderName: feedbackFolderName,
        beforeMap: beforeMap,
        afterMap: afterMap,
        beforeAssets: beforeAssets,
        afterAssets: afterAssets,
        sharedAssets: sharedAssets,
        feedbackJsonEntries: feedbackJsonEntries,
        hasBeforeFolder: Object.keys(beforeMap).length > 0 || Object.keys(beforeAssets).length > 0 || cleaned.some(function (x) { return BEFORE_ALIASES.indexOf(stripAccents(x.relativePath.split('/')[0])) !== -1; }),
        hasAfterFolder: Object.keys(afterMap).length > 0 || Object.keys(afterAssets).length > 0 || cleaned.some(function (x) { return AFTER_ALIASES.indexOf(stripAccents(x.relativePath.split('/')[0])) !== -1; })
      };
    }

    function computeComparison(beforeMap, afterMap, options) {
      var opts = options || {};
      var includeNonMd = !!opts.includeNonMd;
      var ignoreWhitespace = !!opts.ignoreWhitespace;
      var contextLines = typeof opts.contextLines === 'number' ? opts.contextLines : 3;

      var allPathsSet = Object.create(null);
      Object.keys(beforeMap || {}).forEach(function (p) { allPathsSet[p] = true; });
      Object.keys(afterMap || {}).forEach(function (p) { allPathsSet[p] = true; });

      var paths = Object.keys(allPathsSet).filter(function (p) {
        return includeNonMd ? isSupportedTextFile(p) : isMarkdownFile(p);
      }).sort(function (a, b) { return a.localeCompare(b, 'es'); });

      var files = [];
      var stats = {
        totalFiles: 0,
        changedFiles: 0,
        modifiedFiles: 0,
        addedFiles: 0,
        deletedFiles: 0,
        unchangedFiles: 0,
        totalAdditions: 0,
        totalDeletions: 0
      };

      for (var i = 0; i < paths.length; i++) {
        var path = paths[i];
        var inBefore = Object.prototype.hasOwnProperty.call(beforeMap || {}, path);
        var inAfter = Object.prototype.hasOwnProperty.call(afterMap || {}, path);
        var oldText = inBefore ? beforeMap[path] : '';
        var newText = inAfter ? afterMap[path] : '';

        var ops = DiffEngine.diffLines(oldText, newText, { ignoreWhitespace: ignoreWhitespace });
        var annotatedOps = DiffEngine.annotateWordDiffs(ops);
        var additions = 0;
        var deletions = 0;
        for (var j = 0; j < annotatedOps.length; j++) {
          if (annotatedOps[j].type === 'insert') additions++;
          else if (annotatedOps[j].type === 'delete') deletions++;
        }

        var status;
        if (!inBefore && inAfter) {
          status = 'added';
          stats.addedFiles++;
          stats.changedFiles++;
        } else if (inBefore && !inAfter) {
          status = 'deleted';
          stats.deletedFiles++;
          stats.changedFiles++;
        } else if (additions > 0 || deletions > 0) {
          status = 'modified';
          stats.modifiedFiles++;
          stats.changedFiles++;
        } else {
          status = 'unchanged';
          stats.unchangedFiles++;
        }

        stats.totalFiles++;
        stats.totalAdditions += additions;
        stats.totalDeletions += deletions;

        var splitRows = DiffEngine.buildSplitRows(annotatedOps);
        files.push({
          path: path,
          isMarkdown: isMarkdownFile(path),
          status: status,
          oldText: oldText,
          newText: newText,
          additions: additions,
          deletions: deletions,
          ops: annotatedOps,
          hunks: DiffEngine.buildHunks(annotatedOps, contextLines),
          splitRows: splitRows,
          splitHunks: DiffEngine.buildSplitHunks(splitRows, contextLines)
        });
      }

      return { files: files, stats: stats };
    }

    // Browser FileSystemHandle recursive traversal (supports saving directly back to feedback/)
    async function readFromDirectoryHandle(dirHandle, prefix) {
      var entries = [];
      var base = prefix ? prefix + '/' : '';
      for await (var pair of dirHandle.entries()) {
        var name = pair[0];
        var handle = pair[1];
        var rel = base + name;
        if (isIgnoredPath(rel)) continue;
        if (handle.kind === 'directory') {
          var sub = await readFromDirectoryHandle(handle, rel);
          for (var i = 0; i < sub.length; i++) entries.push(sub[i]);
        } else if (handle.kind === 'file') {
          if (isImageFile(rel)) {
            var imgFile = await handle.getFile();
            if (imgFile.size <= 5 * 1024 * 1024) {
              var dataUrl = await readFileAsDataUrl(imgFile, rel);
              if (dataUrl) entries.push({ relativePath: rel, isAsset: true, dataUrl: dataUrl });
            }
          } else if (isSupportedTextFile(rel) || /\.json$/i.test(rel)) {
            var file = await handle.getFile();
            if (file.size <= 5 * 1024 * 1024) {
              var text = await file.text();
              entries.push({ relativePath: rel, text: text });
            }
          }
        }
      }
      return entries;
    }

    function readAllDirectoryEntries(reader) {
      return new Promise(function (resolve, reject) {
        var all = [];
        function nextBatch() {
          reader.readEntries(function (batch) {
            if (!batch || batch.length === 0) resolve(all);
            else {
              for (var i = 0; i < batch.length; i++) all.push(batch[i]);
              nextBatch();
            }
          }, reject);
        }
        nextBatch();
      });
    }

    async function readFromWebkitEntry(entry, prefix) {
      var rel = prefix ? prefix + '/' + entry.name : entry.name;
      if (isIgnoredPath(rel)) return [];
      if (entry.isFile) {
        var isImg = isImageFile(rel);
        if (!isImg && !isSupportedTextFile(rel) && !/\.json$/i.test(rel)) return [];
        return new Promise(function (resolve) {
          entry.file(function (file) {
            if (file.size > 5 * 1024 * 1024) { resolve([]); return; }
            if (isImg) {
              readFileAsDataUrl(file, rel).then(function (dataUrl) {
                resolve(dataUrl ? [{ relativePath: rel, isAsset: true, dataUrl: dataUrl }] : []);
              });
              return;
            }
            file.text().then(function (text) {
              resolve([{ relativePath: rel, text: text }]);
            }).catch(function () { resolve([]); });
          }, function () { resolve([]); });
        });
      }
      if (entry.isDirectory) {
        var reader = entry.createReader();
        var children = await readAllDirectoryEntries(reader);
        var collected = [];
        for (var i = 0; i < children.length; i++) {
          var sub = await readFromWebkitEntry(children[i], rel);
          for (var j = 0; j < sub.length; j++) collected.push(sub[j]);
        }
        return collected;
      }
      return [];
    }

    async function readFromFileList(fileList, stripFirstFolder) {
      var entries = [];
      for (var i = 0; i < fileList.length; i++) {
        var f = fileList[i];
        var rel = normalizePath(f.webkitRelativePath || f.name);
        if (stripFirstFolder && rel.indexOf('/') !== -1) {
          rel = rel.slice(rel.indexOf('/') + 1);
        }
        if (!rel || isIgnoredPath(rel)) continue;
        var isImg = isImageFile(rel);
        if (!isImg && !isSupportedTextFile(rel) && !/\.json$/i.test(rel)) continue;
        if (f.size > 5 * 1024 * 1024) continue;
        if (isImg) {
          var imgUrl = await readFileAsDataUrl(f, rel);
          if (imgUrl) entries.push({ relativePath: rel, isAsset: true, dataUrl: imgUrl });
          continue;
        }
        var text = await f.text();
        entries.push({ relativePath: rel, text: text });
      }
      return entries;
    }

    async function readFeedbackFromDirectoryHandle(rootDirHandle) {
      if (!rootDirHandle || typeof rootDirHandle.entries !== 'function') return [];
      var jsonEntries = [];
      for await (var pair of rootDirHandle.entries()) {
        var name = pair[0];
        var handle = pair[1];
        if (handle && handle.kind === 'directory' && FEEDBACK_ALIASES.indexOf(stripAccents(name)) !== -1) {
          var sub = await readFromDirectoryHandle(handle, '');
          for (var i = 0; i < sub.length; i++) {
            if (/\.json$/i.test(sub[i].relativePath)) {
              jsonEntries.push({ filename: sub[i].relativePath, rawText: sub[i].text });
            }
          }
        }
      }
      return jsonEntries;
    }

    function searchContent(files, query, options) {
      var opts = options || {};
      var changedOnly = !!opts.changedOnly;
      var qNorm = stripAccents(query || '');
      if (!qNorm) {
        return { query: query || '', totalFilesMatched: 0, totalMatches: 0, totalChangedMatches: 0, groups: [] };
      }

      var groups = [];
      var totalMatches = 0;
      var totalChangedMatches = 0;
      var list = files || [];

      for (var i = 0; i < list.length; i++) {
        var f = list[i];
        var ops = f.ops || [];
        var matches = [];
        var fChangedMatches = 0;
        for (var j = 0; j < ops.length; j++) {
          var op = ops[j];
          if (changedOnly && op.type === 'equal') continue;
          if (stripAccents(op.text).indexOf(qNorm) !== -1) {
            if (op.type !== 'equal') fChangedMatches++;
            matches.push({
              type: op.type,
              oldLine: op.oldLine,
              newLine: op.newLine,
              text: op.text
            });
          }
        }
        if (matches.length > 0) {
          totalMatches += matches.length;
          totalChangedMatches += fChangedMatches;
          groups.push({
            path: f.path,
            status: f.status,
            totalMatches: matches.length,
            changedMatches: fChangedMatches,
            matches: matches
          });
        }
      }

      return {
        query: query || '',
        totalFilesMatched: groups.length,
        totalMatches: totalMatches,
        totalChangedMatches: totalChangedMatches,
        groups: groups
      };
    }

    return {
      normalizePath: normalizePath,
      stripAccents: stripAccents,
      isIgnoredPath: isIgnoredPath,
      isBinaryContent: isBinaryContent,
      isMarkdownFile: isMarkdownFile,
      isImageFile: isImageFile,
      isSupportedTextFile: isSupportedTextFile,
      classifyBundleEntries: classifyBundleEntries,
      computeComparison: computeComparison,
      searchContent: searchContent,
      readFromDirectoryHandle: readFromDirectoryHandle,
      readFeedbackFromDirectoryHandle: readFeedbackFromDirectoryHandle,
      readFromWebkitEntry: readFromWebkitEntry,
      readFromFileList: readFromFileList
    };
  })();

