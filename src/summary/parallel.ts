// W6-36: one request per part, at most four running for a conversation.
export async function runSummaryParts<T>(next: () => T | undefined, run: (part: T) => Promise<void>) {
  async function worker() {
    for (let part = next(); part !== undefined; part = next()) await run(part);
  }
  await Promise.all(Array.from({ length: 4 }, worker));
}
