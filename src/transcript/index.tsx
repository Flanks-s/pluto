// Public surface of the transcript lane (L3). Keep these exports and their props stable: L1 places them in columns.
import { memo } from 'react';
import type { ConvId } from '../store/types';
import { TranscriptInner } from './TranscriptView';
import { BriefInner } from './BriefView';

export interface TranscriptViewProps {
  conv: ConvId;
  /** Reading width in px (the column body width). */
  width: number;
  height: number;
  /** Organic's full column (S0102-D1, W6-29): the text runs full bleed, from the window top to its bottom, behind the
   *  column header and the composer, under scroll edges; `width` / `height` stay the reading box. */
  bleed?: boolean;
}

/** Full column: the whole conversation, scrollable, virtualised for long ones, follows streaming at the bottom.
 *  S0201-05 (W7-11): memo, so a column body that renders again (its view changes as a switch starts and ends) does not
 *  render the whole transcript with it: it reads everything else from the store itself. */
export const TranscriptView = memo(function TranscriptView({ conv, width, height, bleed }: TranscriptViewProps) {
  // A different conversation is a different scroll position, open rows and bottom-follow state.
  return <TranscriptInner key={conv} conv={conv} width={width} height={height} bleed={bleed} />;
});

export interface BriefViewProps { conv: ConvId; width: number; height: number }

/** Brief column (S0102-D2, C 0.2): the conversation as lyric blocks a screen at a time, rich content as covers; its
 *  approvals and questions are "for you" covers in the sheet (the island acts, cards inform), so no request rows
 *  under it any more. The wrapper is the block flights' brief viewport (flights.ts planBlocks). */
export function BriefView({ conv, width, height }: BriefViewProps) {
  return (
    <div className="oc-brief-with-requests" style={{ width, height }}>
      <BriefInner key={conv} conv={conv} width={width} height={height} />
    </div>
  );
}
