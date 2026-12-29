export function createParser(onRow) {
  let row = [];
  let field = '';
  let quoted = false;
  let held = '';
  const endRow = () => { row.push(field); onRow(row); row = []; field = ''; };
  const parse = (text) => {
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c !== '"') field += c;
        else if (text[i + 1] === '"') { field += '"'; i++; }
        else quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\r' && text[i + 1] === '\n') { endRow(); i++; }
      else if (c === '\n') endRow();
      else field += c;
    }
  };
  return {
    // Quotes and carriage returns at the end of a chunk wait for what follows them.
    push(text) {
      const all = held + text;
      const cut = all.length - /["\r]*$/.exec(all)[0].length;
      held = all.slice(cut);
      parse(all.slice(0, cut));
    },
    end() { parse(held); held = ''; if (field !== '' || row.length) endRow(); },
  };
}
