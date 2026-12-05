// SF Symbol stand-ins, copied from Canopy (design/canopy/Prototype.dc.html, its .cn-i mask images, URL-decoded):
// 16 x 16, drawn in currentColor instead of Canopy's black mask. The name is the SF Symbol each one stands for.
export const SYMBOLS: Record<string, string> = {
  'magnifyingglass':
    "<circle cx='7' cy='7' r='4.6' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.5'/><path d='m10.4 10.4 3.6 3.6' stroke='currentColor' " +
    "fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.6'/>",
  'chevron.left':
    "<path d='M10.2 2.8 5 8l5.2 5.2' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.9'/>",
  'chevron.right':
    "<path d='m5.8 2.8 5.2 5.2-5.2 5.2' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.9'/>",
  'chevron.up':
    "<path d='M3.5 10.2 8 5.7l4.5 4.5' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='2'/>",
  'chevron.down':
    "<path d='M3.5 6l4.5 4.5L12.5 6' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='2'/>",
  'chevron.up.chevron.down':
    "<path d='M5 6.2 8 3.3l3 2.9M5 9.8l3 2.9 3-2.9' stroke='currentColor' fill='none' " +
    "stroke-linecap='round' stroke-linejoin='round' stroke-width='1.6'/>",
  'gearshape.fill':
    "<circle cx='8' cy='8' r='6' fill='none' stroke='currentColor' stroke-width='2.4' " +
    "stroke-dasharray='2.3 2.41'/><path fill-rule='evenodd' d='M8 3.3a4.7 4.7 0 1 1 0 9.4 4.7 4.7 0 1 1 " +
    "0-9.4zM8 6a2 2 0 1 0 0 4 2 2 0 1 0 0-4z' fill='currentColor'/>",
  'bell.badge.fill':
    "<path d='M7.4 2.2c-2.2.3-3.6 2.1-3.6 4.3v2.4L2.5 11v.8h10.6V11l-1.2-2V7.6a3.4 3.4 0 0 1-4.5-5.4z' " +
    "fill='currentColor'/><path d='M6.2 12.6a1.8 1.8 0 0 0 3.6 0z' fill='currentColor'/><circle cx='12' " +
    "cy='3.8' r='2.4' fill='currentColor'/>",
  'circle.lefthalf.filled':
    "<circle cx='8' cy='8' r='6' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.4'/><path d='M8 2a6 6 0 0 0 0 12z' fill='currentColor'/>",
  'leaf.fill':
    "<path d='M14 2C7 2 2.5 5.5 2.5 10.5c0 1 .2 2 .6 2.8C4.6 9.8 7.2 7.6 10.4 6.4 7.6 8 5.4 10.4 4 " +
    "14c4.6.4 10-2.4 10-12z' fill='currentColor'/>",
  'keyboard':
    "<rect x='1' y='3.8' width='14' height='8.4' rx='1.7' stroke='currentColor' fill='none' " +
    "stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path d='M3.6 6.6h.6M5.9 " +
    "6.6h.6M8.2 6.6h.6M10.5 6.6h.6M12.2 6.6h.4M3.6 8.2h.6M12.2 8.2h.4M4.8 9.9h6.4' stroke='currentColor' " +
    "fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/>",
  'info.circle':
    "<circle cx='8' cy='8' r='6.2' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.3'/><path d='M8 7.2v4' stroke='currentColor' fill='none' " +
    "stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5'/><circle cx='8' cy='4.9' r='0.9' " +
    "fill='currentColor'/>",
  'pencil':
    "<path d='m3 13 .6-2.8L10.8 3l2.2 2.2-7.2 7.2z' stroke='currentColor' fill='none' " +
    "stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/>",
  'trash':
    "<path d='M2.4 4.2h11.2M6.1 4V2.6h3.8V4M3.7 4.3l.7 8.8a1.1 1.1 0 0 0 1.1 1h5a1.1 1.1 0 0 0 " +
    "1.1-1l.7-8.8M6.6 6.7v4.8M9.4 6.7v4.8' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.25'/>",
  // W6-44: the Custom accent dot (Canopy cn-sym plus / eyedropper).
  'plus':
    "<path d='M8 3.2v9.6M3.2 8h9.6' stroke='currentColor' fill='none' stroke-linecap='round' stroke-width='1.6'/>",
  'eyedropper':
    "<path d='M10.4 2.5a1.7 1.7 0 0 1 2.4 0l.7.7a1.7 1.7 0 0 1 0 2.4l-1.8 1.8-3.1-3.1z' fill='currentColor'/>" +
    "<path d='M7.8 4.3l3.9 3.9' stroke='currentColor' fill='none' stroke-linecap='round' stroke-width='1.5'/>" +
    "<path d='M9.2 5.9 4.1 11a1.3 1.3 0 0 0-.3.5l-.6 1.8 1.8-.6a1.3 1.3 0 0 0 .5-.3l5.1-5.1' stroke='currentColor' " +
    "fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/>",
  'arrow.uturn.backward':
    "<path d='M5.5 4 2.5 7l3 3' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.5'/><path d='M2.8 7h7a3.4 3.4 0 0 1 0 6.8H7' " +
    "stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' " +
    "stroke-width='1.5'/>",
  'record.circle':
    "<circle cx='8' cy='8' r='6.2' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.3'/><circle cx='8' cy='8' r='3' fill='currentColor'/>",
  'lock.fill':
    "<rect x='3.3' y='7' width='9.4' height='7.2' rx='1.6' fill='currentColor'/><path d='M5.4 " +
    "7.2V5.1a2.6 2.6 0 0 1 5.2 0v2.1' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.6'/>",
  'xmark':
    "<path d='m4 4 8 8m0-8-8 8' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='1.6'/>",
  'checkmark':
    "<path d='M3.2 8.4 6.4 11.4 12.8 4.6' stroke='currentColor' fill='none' stroke-linecap='round' " +
    "stroke-linejoin='round' stroke-width='2'/>",
  'square.and.arrow.down':
    "<path d='M5.6 6.2H4.1a1.1 1.1 0 0 0-1.1 1.1v5.6A1.1 1.1 0 0 0 4.1 14h7.8a1.1 1.1 0 0 0 1.1-1.1V7.3a1.1 1.1 0 0 0-1.1-1.1h-1.5' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/><path d='M8 1.6v8.2M5.4 7.3 8 9.9l2.6-2.6' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5'/>",
  'person.text.rectangle':
    "<rect x='1.3' y='3' width='13.4' height='10' rx='2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><circle cx='5.3' cy='6.9' r='1.5' fill='currentColor'/><path d='M2.9 11.2c.4-1.2 1.3-1.9 2.4-1.9s2 .7 2.4 1.9z' fill='currentColor'/><path d='M9.4 6.6h3.2M9.4 9.4h2.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/>",
  'archivebox.fill':
    "<rect x='1.5' y='2.4' width='13' height='3.3' rx='0.9' fill='currentColor'/><path fill-rule='evenodd' d='M2.5 6.6h11v5.9a1.3 1.3 0 0 1-1.3 1.3H3.8a1.3 1.3 0 0 1-1.3-1.3zM6.1 8.2h3.8v1.3H6.1z' fill='currentColor'/>",
  'internaldrive.fill':
    "<path fill-rule='evenodd' d='M3 4.6h10a1.5 1.5 0 0 1 1.5 1.5v3.8A1.5 1.5 0 0 1 13 11.4H3a1.5 1.5 0 0 1-1.5-1.5V6.1A1.5 1.5 0 0 1 3 4.6zM11.4 7.3a.75.75 0 1 0 0 1.5.75.75 0 1 0 0-1.5zM3.6 7.4h4.6v1.2H3.6z' fill='currentColor'/>",
  'slider.horizontal.3':
    "<path d='M1.8 4h12.4M1.8 8h12.4M1.8 12h12.4' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><circle cx='10.5' cy='4' r='1.9' fill='currentColor'/><circle cx='5' cy='8' r='1.9' fill='currentColor'/><circle cx='9' cy='12' r='1.9' fill='currentColor'/>",
  'sparkles':
    "<path d='M6.8 1.4c.5 2.7 1.9 4.1 4.6 4.6-2.7.5-4.1 1.9-4.6 4.6-.5-2.7-1.9-4.1-4.6-4.6 2.7-.5 4.1-1.9 4.6-4.6z' fill='currentColor'/><path d='M12.3 9c.3 1.3.9 1.9 2.2 2.2-1.3.3-1.9.9-2.2 2.2-.3-1.3-.9-1.9-2.2-2.2 1.3-.3 1.9-.9 2.2-2.2z' fill='currentColor'/>",
  'gauge.medium':
    "<path d='M2.3 11.6a6 6 0 1 1 11.4 0' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5'/><path d='M8 10.4l2.8-4.4' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.6'/><circle cx='8' cy='10.5' r='1.4' fill='currentColor'/>",
  'hand.raised.fill':
    "<path d='M5 7V3.2a1 1 0 0 1 2 0V7V2.4a1 1 0 0 1 2 0V7V3a1 1 0 0 1 2 0v5V5.4a1 1 0 0 1 2 0V10a5 5 0 0 1-5 5c-1.9 0-3-1-4-2.4L2.2 9.6a1 1 0 0 1 1.6-1.2L5 9.6z' fill='currentColor'/>",
  'puzzlepiece.extension.fill':
    "<path d='M2.6 4.6h2.7a1.7 1.7 0 1 1 3.4 0h2.7v2.7a1.7 1.7 0 1 1 0 3.4v2.7H8.7a1.7 1.7 0 1 0-3.4 0H2.6v-2.9a1.6 1.6 0 1 0 0-3.2z' fill='currentColor'/>",
  'cursorarrow.rays':
    "<path d='M5.6 5.6 13.4 8.7l-3.3 1.3-1.4 3.4z' fill='currentColor'/><path d='M3.9 1.7l.6 1.9M1.7 3.9l1.9.6M1.4 6.9h1.8M6.9 1.4v1.8' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/>",
  'camera.viewfinder':
    "<path d='M1.8 5.2V3a1.2 1.2 0 0 1 1.2-1.2h2.2M10.8 1.8H13A1.2 1.2 0 0 1 14.2 3v2.2M14.2 10.8V13a1.2 1.2 0 0 1-1.2 1.2h-2.2M5.2 14.2H3A1.2 1.2 0 0 1 1.8 13v-2.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path fill-rule='evenodd' d='M5 6.2h1.1l.8-1.1h2.2l.8 1.1H11a.9.9 0 0 1 .9.9v3.2a.9.9 0 0 1-.9.9H5a.9.9 0 0 1-.9-.9V7.1a.9.9 0 0 1 .9-.9zM8 7.1a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 1 0 0-2.6z' fill='currentColor'/>",
  'globe':
    "<circle cx='8' cy='8' r='6.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><ellipse cx='8' cy='8' rx='2.6' ry='6.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.2'/><path d='M1.9 8h12.2M2.9 4.9h10.2M2.9 11.1h10.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.1'/>",
  'network':
    "<path d='M8 3.5 3.8 11.8M8 3.5l4.2 8.3M3.8 12h8.4' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><circle cx='8' cy='3.4' r='2' fill='currentColor'/><circle cx='3.6' cy='12' r='2' fill='currentColor'/><circle cx='12.4' cy='12' r='2' fill='currentColor'/>",
  'person.crop.circle':
    "<circle cx='8' cy='8' r='6.3' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><circle cx='8' cy='6.4' r='2.2' fill='currentColor'/><path d='M3.8 12.3c.9-1.5 2.4-2.4 4.2-2.4s3.3.9 4.2 2.4A6 6 0 0 1 3.8 12.3z' fill='currentColor'/>",
  'sunrise.fill':
    "<path d='M3.6 11.8a4.4 4.4 0 0 1 8.8 0z' fill='currentColor'/><path d='M1.5 13.6h13M8 1.6v2.6M3.1 4.6l1.5 1.5M12.9 4.6l-1.5 1.5M1.4 9.2h1.6M13 9.2h1.6' stroke='currentColor' stroke-width='1.4' stroke-linecap='round' fill='none'/>",
  'lock.shield':
    "<path d='M8 1.6 13.4 3.7v3.9c0 3.2-2.3 5.7-5.4 6.8-3.1-1.1-5.4-3.6-5.4-6.8V3.7z' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><rect x='5.6' y='7.2' width='4.8' height='3.6' rx='0.8' fill='currentColor'/><path d='M6.6 7.2V6.2a1.4 1.4 0 0 1 2.8 0v1' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.1'/>",
  'checkmark.shield':
    "<path d='M8 1.6 13.4 3.7v3.9c0 3.2-2.3 5.7-5.4 6.8-3.1-1.1-5.4-3.6-5.4-6.8V3.7z' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path d='m5.6 8 1.7 1.7L10.6 6.3' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/>",
  'exclamationmark.shield.fill':
    "<path fill-rule='evenodd' d='M8 1.3 13.7 3.5v4.1c0 3.4-2.4 6-5.7 7.1-3.3-1.1-5.7-3.7-5.7-7.1V3.5zM7.2 4.6h1.6v4.2H7.2zM8 10.1a1 1 0 1 1 0 2 1 1 0 0 1 0-2z' fill='currentColor'/>",
  'accessibility':
    "<circle cx='8' cy='8' r='6.3' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><circle cx='8' cy='4.9' r='1.1' fill='currentColor'/><path d='M4.8 6.8h6.4M8 6.8v2.8M8 9.6l-1.7 2.6M8 9.6l1.7 2.6' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/>",
  'rectangle.dashed.badge.record':
    "<rect x='1.5' y='2.5' width='11' height='9' rx='1.6' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3' stroke-dasharray='2 1.6'/><circle cx='12.4' cy='12' r='2.8' fill='currentColor'/>",
  'sun.max':
    "<circle cx='8' cy='8' r='2.7' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/><path d='M8 1.4v1.5M8 13.1v1.5M1.4 8h1.5M13.1 8h1.5M3.3 3.3l1.1 1.1M11.6 11.6l1.1 1.1M3.3 12.7l1.1-1.1M11.6 4.4l1.1-1.1' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/>",
  'clock':
    "<circle cx='8' cy='8' r='6.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path d='M8 4.5V8l2.4 1.6' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/>",
  'link':
    "<path d='M6.9 9.1a2.6 2.6 0 0 0 3.7 0l2.2-2.2a2.6 2.6 0 0 0-3.7-3.7l-1 1M9.1 6.9a2.6 2.6 0 0 0-3.7 0L3.2 9.1a2.6 2.6 0 0 0 3.7 3.7l1-1' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/>",
  'server.rack':
    "<rect x='2.5' y='2.2' width='11' height='5' rx='1.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.2'/><rect x='2.5' y='8.8' width='11' height='5' rx='1.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.2'/><path d='M8.5 4.7h3M8.5 11.3h3' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.1'/><circle cx='5' cy='4.7' r='0.8' fill='currentColor'/><circle cx='5' cy='11.3' r='0.8' fill='currentColor'/>",
  'laptopcomputer':
    "<rect x='3' y='3.2' width='10' height='7.4' rx='0.8' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path d='M1 12.4h14' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5'/>",
  'doc.text':
    "<path d='M4 1.8h5.2L12.4 5v9.2H4z' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path d='M6 8h4.4M6 10.4h4.4' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.2'/>",
  'arrow.clockwise':
    "<path d='M12.6 8.5A4.6 4.6 0 1 1 11 4.6' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/><path d='M11.4 1.9v3.3H8.1' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/>",
  'checkmark.circle':
    "<circle cx='8' cy='8' r='6.3' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path d='M5.3 8.2 7.2 10l3.5-4' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/>",
  'square.and.arrow.up':
    "<path d='M5.6 6.2H4.1a1.1 1.1 0 0 0-1.1 1.1v5.6A1.1 1.1 0 0 0 4.1 14h7.8a1.1 1.1 0 0 0 1.1-1.1V7.3a1.1 1.1 0 0 0-1.1-1.1h-1.5' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.4'/><path d='M8 9.6V1.8M5.4 4.3 8 1.7l2.6 2.6' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.5'/>",
  'terminal':
    "<rect x='1.8' y='2.6' width='12.4' height='10.8' rx='2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path d='m4.6 6.2 2 1.8-2 1.8M8 10h3.4' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/>",
  'archivebox':
    "<rect x='1.8' y='2.6' width='12.4' height='3.2' rx='0.8' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/><path d='M2.8 5.8v6.6a1 1 0 0 0 1 1h8.4a1 1 0 0 0 1-1V5.8M6.4 8.4h3.2' stroke='currentColor' fill='none' stroke-linecap='round' stroke-linejoin='round' stroke-width='1.3'/>",
};
