export function createParser(onRow) {
  let row = [];
  let field = '';
  let state = 'plain'; // plain, quoted, or quote: a quote was read inside quotes, the next character tells which kind
  let cr = false; // a carriage return outside quotes: part of the line end only when LF follows
  const endField = () => { row.push(field); field = ''; };
  return {
    push(text) {
      for (const c of text) {
        if (state === 'quoted') { if (c === '"') state = 'quote'; else field += c; continue; }
        if (state === 'quote') {
          if (c === '"') { field += '"'; state = 'quoted'; continue; }
          state = 'plain';
        }
        if (cr) { cr = false; if (c !== '\n') field += '\r'; }
        if (c === '"') state = 'quoted';
        else if (c === ',') endField();
        else if (c === '\n') { endField(); onRow(row); row = []; }
        else if (c === '\r') cr = true;
        else field += c;
      }
    },
    end() { if (field !== '' || row.length) { endField(); onRow(row); } },
  };
}
