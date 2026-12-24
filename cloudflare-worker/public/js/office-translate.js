// JP-VN Translate · Dịch giữ nguyên định dạng Word (.docx), Excel (.xlsx), PowerPoint (.pptx) ngay trên trình duyệt bằng JSZip
(function () {
  var MAX_OFFICE_BYTES = 8 * 1024 * 1024;
  var MAX_SEGMENTS = 300;
  var XML_NS = 'http://www.w3.org/XML/1998/namespace';

  function loadJsZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
      s.onload = function () {
        if (window.JSZip) resolve(window.JSZip);
        else reject(new Error('Không khởi tạo được JSZip.'));
      };
      s.onerror = function () { reject(new Error('Không tải được thư viện JSZip để đọc file Office.')); };
      document.head.appendChild(s);
    });
  }

  function isTranslatableText(str) {
    var t = String(str || '').trim();
    if (!t) return false;
    if (/^[\d\s.,:%+\-/$¥€₩₫()[\]#@!?*=_~|\\<>]+$/.test(t)) return false;
    return true;
  }

  function collectXmlTargets(xmlDoc, containerTag, textTag, segments) {
    var nodes = xmlDoc.getElementsByTagNameNS('*', containerTag);
    for (var i = 0; i < nodes.length; i++) {
      var container = nodes[i];
      var textNodes = container.getElementsByTagNameNS('*', textTag);
      if (!textNodes || !textNodes.length) continue;
      var combined = '';
      var arr = [];
      for (var j = 0; j < textNodes.length; j++) {
        arr.push(textNodes[j]);
        combined += textNodes[j].textContent || '';
      }
      if (!isTranslatableText(combined)) continue;
      if (segments.length >= MAX_SEGMENTS) break;
      (function (tNodes, rawText) {
        var leading = (rawText.match(/^\s+/) || [''])[0];
        var trailing = (rawText.match(/\s+$/) || [''])[0];
        segments.push({
          text: rawText.trim().replace(/\r?\n\s*\r?\n/g, '\n'),
          apply: function (translated) {
            tNodes[0].textContent = leading + translated + trailing;
            try { tNodes[0].setAttributeNS(XML_NS, 'xml:space', 'preserve'); } catch (_) {
              try { tNodes[0].setAttribute('xml:space', 'preserve'); } catch (__) {}
            }
            for (var k = 1; k < tNodes.length; k++) {
              tNodes[k].textContent = '';
            }
          }
        });
      })(arr, combined);
    }
  }

  function callTranslateApi(text, opts) {
    return fetch('/api/translate/text', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        text: text,
        sourceLang: opts.sourceLang || 'vi',
        targetLang: opts.targetLang || 'ja',
        tone: opts.tone || 'polite',
        glossary: opts.glossary || ''
      })
    })
      .then(function (r) { return r.json().then(function (d) { return { ok: r.ok, data: d }; }); })
      .then(function (res) {
        if (!res.ok) throw new Error((res.data && res.data.error) || 'Dịch thất bại.');
        return res.data;
      });
  }

  function translateBatches(segments, opts) {
    var batches = [];
    var cur = [];
    var curLen = 0;
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      var sText = seg.text.length > 1500 ? seg.text.slice(0, 1500) : seg.text;
      if ((curLen + sText.length + 2 > 3400 || cur.length >= 18) && cur.length > 0) {
        batches.push(cur);
        cur = [];
        curLen = 0;
      }
      cur.push({ seg: seg, text: sText });
      curLen += sText.length + 2;
    }
    if (cur.length > 0) batches.push(cur);

    var totalHits = 0;
    var doneCount = 0;
    var chain = Promise.resolve();

    batches.forEach(function (batch, bIdx) {
      chain = chain.then(function () {
        if (opts.onProgress) {
          opts.onProgress('Đang dịch nhóm ' + (bIdx + 1) + ' / ' + batches.length + ' (' + doneCount + '/' + segments.length + ' đoạn)…');
        }
        var joined = batch.map(function (item) { return item.text; }).join('\n\n');
        return callTranslateApi(joined, opts).then(function (data) {
          totalHits += Number(data.glossaryHits) || 0;
          var parts = String(data.translatedText || '').split(/\r?\n\s*\r?\n/);
          if (parts.length === batch.length) {
            for (var k = 0; k < batch.length; k++) {
              batch[k].seg.apply(parts[k].trim());
            }
            doneCount += batch.length;
            return;
          }
          // Dự phòng khi số đoạn bị gộp/tách: dịch từng đoạn để không lệch vị trí ô/đoạn
          var sub = Promise.resolve();
          batch.forEach(function (item) {
            sub = sub.then(function () {
              return callTranslateApi(item.text, opts).then(function (one) {
                totalHits += Number(one.glossaryHits) || 0;
                item.seg.apply(String(one.translatedText || item.text).trim());
                doneCount++;
              });
            });
          });
          return sub;
        });
      });
    });

    return chain.then(function () { return { translatedSegments: doneCount, glossaryHits: totalHits }; });
  }

  function mimeForExt(ext) {
    if (ext === 'docx') return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (ext === 'xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (ext === 'pptx') return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    return 'application/octet-stream';
  }

  window.translateOfficeFile = function (file, opts) {
    var options = opts || {};
    var lower = String((file && file.name) || '').toLowerCase();
    var ext = lower.endsWith('.docx') ? 'docx' : (lower.endsWith('.xlsx') ? 'xlsx' : (lower.endsWith('.pptx') ? 'pptx' : ''));
    if (!ext) return Promise.reject(new Error('Định dạng file Office không được hỗ trợ.'));
    if (file.size > MAX_OFFICE_BYTES) {
      return Promise.reject(new Error('File Office quá lớn (tối đa 8MB trên trình duyệt).'));
    }

    if (options.onProgress) options.onProgress('Đang giải nén cấu trúc ' + ext.toUpperCase() + ' giữ nguyên bố cục…');
    return loadJsZip()
      .then(function (JSZip) { return file.arrayBuffer().then(function (buf) { return JSZip.loadAsync(buf); }); })
      .then(function (zip) {
        var xmlEntries = [];
        zip.forEach(function (relPath, entry) {
          if (entry.dir) return;
          if (ext === 'docx' && /^word\/(document|header\d+|footer\d+)\.xml$/i.test(relPath)) {
            xmlEntries.push({ path: relPath, entry: entry, container: 'p', textTag: 't' });
          } else if (ext === 'xlsx' && /^xl\/sharedStrings\.xml$/i.test(relPath)) {
            xmlEntries.push({ path: relPath, entry: entry, container: 'si', textTag: 't' });
          } else if (ext === 'xlsx' && /^xl\/worksheets\/sheet\d+\.xml$/i.test(relPath)) {
            xmlEntries.push({ path: relPath, entry: entry, container: 'is', textTag: 't' });
          } else if (ext === 'pptx' && /^ppt\/(slides\/slide\d+|notesSlides\/notesSlide\d+)\.xml$/i.test(relPath)) {
            xmlEntries.push({ path: relPath, entry: entry, container: 'p', textTag: 't' });
          }
        });

        if (!xmlEntries.length) {
          throw new Error('Không tìm thấy nội dung văn bản hợp lệ trong file ' + ext.toUpperCase() + '.');
        }

        var parser = new DOMParser();
        var parsedDocs = [];
        var segments = [];
        var loadChain = Promise.resolve();

        xmlEntries.forEach(function (item) {
          loadChain = loadChain.then(function () {
            if (segments.length >= MAX_SEGMENTS) return;
            return item.entry.async('string').then(function (xmlStr) {
              var doc = parser.parseFromString(xmlStr, 'application/xml');
              if (doc.getElementsByTagName('parsererror').length > 0) return;
              var before = segments.length;
              collectXmlTargets(doc, item.container, item.textTag, segments);
              if (segments.length > before) {
                parsedDocs.push({ path: item.path, doc: doc });
              }
            });
          });
        });

        return loadChain.then(function () {
          if (!segments.length) {
            throw new Error('File không có đoạn văn bản nào cần dịch.');
          }
          return translateBatches(segments, options).then(function (stats) {
            if (options.onProgress) options.onProgress('Đang đóng gói lại file ' + ext.toUpperCase() + ' giữ nguyên bảng biểu & hình ảnh…');
            var serializer = new XMLSerializer();
            parsedDocs.forEach(function (d) {
              zip.file(d.path, serializer.serializeToString(d.doc));
            });
            return zip.generateAsync({ type: 'blob', mimeType: mimeForExt(ext) }).then(function (blob) {
              var origName = file.name || ('document.' + ext);
              var dot = origName.lastIndexOf('.');
              var dst = options.targetLang || 'ja';
              var outputFilename = (dot > 0 ? origName.slice(0, dot) : origName) + '_' + dst + '.' + ext;
              return {
                outputFilename: outputFilename,
                translatedSegments: stats.translatedSegments,
                glossaryHits: stats.glossaryHits,
                blob: blob
              };
            });
          });
        });
      });
  };
})();
