export function createParser(onRow) {
  let row = [];
  let field = '';
  let quoted = false;
  let maybe = false;
  const endRow = () => { row.push(field.replace(/\r$/, '')); onRow(row); row = []; field = ''; };
  return {
    push(text) {
      for (const c of text) {
        if (quoted && maybe) { maybe = false; if (c === '"') { field += '"'; continue; } quoted = false; }
        if (quoted) { if (c === '"') maybe = true; else field += c; }
        else if (c === '"') quoted = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n') endRow();
        else field += c;
      }
    },
    end() { if (field !== '' || row.length) endRow(); },
  };
}
