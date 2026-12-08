/** Incrementally projects the root text string without parsing document source. */
export class ResponseTextStream {
  private depth = 0;
  private inString = false;
  private expectKey = false;
  private key = '';
  private keyToken = '';
  private readingKey = false;
  private readingText = false;
  private escape = '';
  private pendingSurrogate = '';
  private disabled = false;

  append(input: string): string {
    if (this.disabled) return '';
    let output = this.pendingSurrogate;
    this.pendingSurrogate = '';
    for (const char of input) {
      if (this.inString) {
        if (this.readingKey) this.keyToken += char;
        if (this.escape) {
          this.escape += char;
          if (this.escape === '\\u' || (this.escape.startsWith('\\u') && this.escape.length < 6))
            continue;
          if (this.readingText) {
            try {
              output += JSON.parse(`"${this.escape}"`) as string;
            } catch {
              this.disabled = true;
              return output;
            }
          }
          this.escape = '';
        } else if (char === '\\') this.escape = '\\';
        else if (char === '"') {
          this.inString = false;
          if (this.readingKey) {
            try {
              this.key = JSON.parse(this.keyToken) as string;
            } catch {
              this.disabled = true;
              return output;
            }
          } else if (this.depth === 1) this.key = '';
          this.readingText = false;
        } else if (this.readingText) output += char;
        // Root keys are bounded independently of arbitrarily large documents.
        if (this.readingKey && this.keyToken.length > 256) {
          this.disabled = true;
          return output;
        }
        continue;
      }
      if (char === '"') {
        this.inString = true;
        this.readingKey = this.depth === 1 && this.expectKey;
        this.keyToken = this.readingKey ? '"' : '';
        this.readingText = this.depth === 1 && !this.expectKey && this.key === 'text';
      } else if (char === '{' || char === '[') {
        this.depth++;
        if (this.depth === 1) this.expectKey = char === '{';
      } else if (char === '}' || char === ']') this.depth--;
      else if (this.depth === 1 && char === ':') this.expectKey = false;
      else if (this.depth === 1 && char === ',') {
        this.expectKey = true;
        this.key = '';
      }
    }
    // Do not publish half a Unicode code point when provider chunks split it.
    const last = output.charCodeAt(output.length - 1);
    if (this.inString && last >= 0xd800 && last <= 0xdbff) {
      this.pendingSurrogate = output.slice(-1);
      output = output.slice(0, -1);
    }
    return output;
  }
}
