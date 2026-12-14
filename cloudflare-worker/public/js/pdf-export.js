// JP-VN Translate · Xuất Biên bản cuộc họp AI dạng PDF chuyên nghiệp (A4 Print-to-PDF)
window.exportSummaryToPdf = function (title, markdown, meta) {
  var safeTitle = String(title || 'Biên bản cuộc họp AI');
  var raw = String(markdown || '');
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  };

  var lines = raw.split(/\r?\n/);
  var bodyHtml = [];
  var inList = false;
  lines.forEach(function (line) {
    var trimmed = line.trim();
    if (!trimmed) {
      if (inList) { bodyHtml.push('</ul>'); inList = false; }
      return;
    }
    if (trimmed.indexOf('### ') === 0) {
      if (inList) { bodyHtml.push('</ul>'); inList = false; }
      bodyHtml.push('<h3>' + esc(trimmed.slice(4)) + '</h3>');
    } else if (trimmed.indexOf('## ') === 0) {
      if (inList) { bodyHtml.push('</ul>'); inList = false; }
      bodyHtml.push('<h2>' + esc(trimmed.slice(3)) + '</h2>');
    } else if (trimmed.indexOf('# ') === 0) {
      if (inList) { bodyHtml.push('</ul>'); inList = false; }
      bodyHtml.push('<h1 class="doc-h1">' + esc(trimmed.slice(2)) + '</h1>');
    } else if (/^[-*]\s+\[[ xX]\]\s+/.test(trimmed)) {
      if (!inList) { bodyHtml.push('<ul class="checklist">'); inList = true; }
      var checked = /^[-*]\s+\[[xX]\]/.test(trimmed);
      var text = trimmed.replace(/^[-*]\s+\[[ xX]\]\s+/, '');
      bodyHtml.push('<li>' + (checked ? '☑ ' : '☐ ') + esc(text) + '</li>');
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) { bodyHtml.push('<ul>'); inList = true; }
      bodyHtml.push('<li>' + esc(trimmed.replace(/^[-*]\s+/, '')) + '</li>');
    } else {
      if (inList) { bodyHtml.push('</ul>'); inList = false; }
      bodyHtml.push('<p>' + esc(trimmed) + '</p>');
    }
  });
  if (inList) bodyHtml.push('</ul>');

  var dateStr = new Date().toLocaleString('vi-VN');
  var metaLine = (meta ? (esc(meta) + ' · ') : '') + 'Xuất lúc ' + esc(dateStr);

  var html = '<!DOCTYPE html><html lang="vi"><head><meta charset="UTF-8">'
    + '<title>' + esc(safeTitle) + '</title>'
    + '<style>'
    + '@page{size:A4;margin:16mm 18mm}'
    + 'body{font-family:"Inter","Segoe UI","Noto Sans JP",sans-serif;color:#111827;line-height:1.65;font-size:13.5px;margin:0;padding:24px;background:#fff}'
    + '.doc-header{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #E9A23B;padding-bottom:12px;margin-bottom:20px}'
    + '.brand{font-weight:700;font-size:18px;letter-spacing:.04em;color:#0E1116}.brand span{color:#D97706}'
    + '.meta{font-size:11.5px;color:#6B7280;text-align:right}'
    + 'h1.doc-h1{font-size:20px;margin:0 0 14px;color:#0E1116}'
    + 'h2{font-size:15px;margin:18px 0 8px;color:#1F2937;border-left:3px solid #E9A23B;padding-left:10px}'
    + 'h3{font-size:13.5px;margin:12px 0 6px;color:#374151}'
    + 'p{margin:0 0 8px}ul{margin:4px 0 12px 20px;padding:0}li{margin:4px 0}'
    + 'ul.checklist{list-style:none;margin-left:4px}'
    + '.footer{margin-top:28px;padding-top:10px;border-top:1px solid #E5E7EB;font-size:11px;color:#9CA3AF;display:flex;justify-content:space-between}'
    + '@media print{body{padding:0}.no-print{display:none}}'
    + '</style></head><body>'
    + '<div class="doc-header"><div class="brand"><span>日</span> VN · JP-VN Translate</div><div class="meta">' + metaLine + '</div></div>'
    + bodyHtml.join('\n')
    + '<div class="footer"><span>Biên bản tự động bởi JP-VN Translate AI</span><span>https://vn-jpn-trans.nam-bule12.workers.dev</span></div>'
    + '<script>window.onload=function(){setTimeout(function(){window.print();},250);};<\/script>'
    + '</body></html>';

  var w = window.open('', '_blank', 'width=860,height=960');
  if (!w) {
    alert('Trình duyệt đang chặn cửa sổ bật lên (Popup). Hãy cho phép mở cửa sổ mới để in/lưu file PDF.');
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
};
