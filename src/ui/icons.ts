import type { DisasterType, SpeciesId } from '../game/types';

export type IconName =
  | 'leaf'
  | 'stats'
  | 'menu'
  | 'play'
  | 'pause'
  | 'close'
  | 'plus'
  | 'minus'
  | 'focus'
  | 'sparkle'
  | 'sun'
  | 'rain'
  | 'fog'
  | 'wind'
  | 'flame'
  | 'drought'
  | 'flood'
  | 'disease'
  | 'heat'
  | 'cold'
  | 'landslide'
  | 'earthquake'
  | 'grass'
  | 'bush'
  | 'tree'
  | 'mushroom'
  | 'rabbit'
  | 'deer'
  | 'wolf'
  | 'elephant'
  | 'tiger'
  | 'bear'
  | 'snake'
  | 'crocodile'
  | 'seedbird'
  | 'hawk'
  | 'eraser'
  | 'hand'
  | 'inspect'
  | 'cull'
  | 'save'
  | 'reset'
  | 'info'
  | 'birth'
  | 'death'
  | 'hunt'
  | 'weather'
  | 'nature'
  | 'ecology'
  | 'milestone'
  | 'clock'
  | 'chevron'
  | 'heart'
  | 'paw'
  | 'trails'
  | 'foodweb'
  | 'timeline'
  | 'download'
  | 'upload'
  | 'trash'
  | 'check'
  | 'arrow';

const icons: Record<IconName, string> = {
  leaf: `<path d="M20.5 3.5C13 3.9 5.8 7.2 4.4 13.2c-1.1 4.8 3.6 7.8 7.5 5.8 6.6-3.3 8.1-9.5 8.6-15.5Z" fill="currentColor" opacity=".92"/><path d="M5 20c2.7-5.4 7-8.8 12-11" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" opacity=".7"/>`,
  stats: `<path d="M4 20V11M10 20V5M16 20v-6M22 20V8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>`,
  menu: `<circle cx="6" cy="12" r="1.8" fill="currentColor"/><circle cx="12" cy="12" r="1.8" fill="currentColor"/><circle cx="18" cy="12" r="1.8" fill="currentColor"/>`,
  play: `<path d="M8 5.8c0-1.1 1.2-1.8 2.1-1.2l9 5.9a1.6 1.6 0 0 1 0 2.7l-9 6.2c-1 .7-2.1 0-2.1-1.2V5.8Z" fill="currentColor"/>`,
  pause: `<rect x="6.5" y="5" width="3.8" height="14" rx="1.4" fill="currentColor"/><rect x="13.7" y="5" width="3.8" height="14" rx="1.4" fill="currentColor"/>`,
  close: `<path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
  plus: `<path d="M12 5v14M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
  minus: `<path d="M5 12h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>`,
  focus: `<circle cx="12" cy="12" r="4.5" fill="none" stroke="currentColor" stroke-width="1.9"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>`,
  sparkle: `<path d="M12 2.8c.6 4.8 2.3 6.5 7.1 7.1-4.8.6-6.5 2.3-7.1 7.1-.6-4.8-2.3-6.5-7.1-7.1 4.8-.6 6.5-2.3 7.1-7.1Z" fill="currentColor"/><path d="M19 15.3c.3 2.2 1 2.9 3.2 3.2-2.2.3-2.9 1-3.2 3.2-.3-2.2-1-2.9-3.2-3.2 2.2-.3 2.9-1 3.2-3.2Z" fill="currentColor" opacity=".65"/>`,
  sun: `<circle cx="12" cy="12" r="4.2" fill="currentColor"/><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4 17 7M7 17l-1.6 1.6" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>`,
  rain: `<path d="M7.2 15.5h9.3a4.2 4.2 0 0 0 .4-8.4 6.2 6.2 0 0 0-11.8 1.7 3.5 3.5 0 0 0 2.1 6.7Z" fill="currentColor" opacity=".9"/><path d="m8.4 17.5-1.2 3M13 17.5l-1.2 3M17.6 17.5l-1.2 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  fog: `<path d="M4 8h11M7 12h13M4 16h12M9 20h10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  wind: `<path d="M3 8h11.5a2.8 2.8 0 1 0-2.7-3.5M3 12h16.2a2.5 2.5 0 1 1-2.3 3.4M3 16h8.7a2.4 2.4 0 1 1-2.1 3.5" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>`,
  flame: `<path d="M12.2 2.6c.8 4.2-2.2 5.2-2.2 8.2 0 1.3.8 2.3 1.9 2.3 1.7 0 2.3-2.1 1.8-4 3 2 4.7 4.4 4.7 7.1A6.4 6.4 0 0 1 12 22.5a6.4 6.4 0 0 1-6.4-6.4c0-4.4 4-6.2 4.5-9.7 1.3.7 2 1.9 2.1 3.2.5-2.2.6-4.5 0-7Z" fill="currentColor"/>`,
  drought: `<circle cx="12" cy="10.5" r="5" fill="currentColor" opacity=".85"/><path d="M12 1.8v2M20.3 6.2l-1.4 1.4M3.7 6.2l1.4 1.4M22 10.5h-2M4 10.5H2M7.5 18l2-3M14.5 15l2 3M12 15.8v5.7M7 21h10" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>`,
  flood: `<path d="M2 14.5c2.4 0 2.4-2 4.8-2s2.4 2 4.8 2 2.4-2 4.8-2 2.4 2 4.8 2M2 19c2.4 0 2.4-2 4.8-2s2.4 2 4.8 2 2.4-2 4.8-2 2.4 2 4.8 2M5 9.5h14M8 5h8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/>`,
  disease: `<circle cx="12" cy="12" r="5.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="10.3" cy="10.5" r="1" fill="currentColor"/><circle cx="13.7" cy="13.5" r="1" fill="currentColor"/>`,
  heat: `<circle cx="12" cy="10.2" r="4.3" fill="currentColor"/><path d="M12 2.4v1.8M19.8 10.2H21M3 10.2h1.4M6.3 4.5l1.2 1.2M17.7 4.5l-1.2 1.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M4.2 17.2c1.6-1.5 3.2-1.5 4.8 0s3.2 1.5 4.8 0 3.2-1.5 4.8 0M6.6 21c1.5-1.3 3-1.3 4.5 0s3 1.3 4.5 0" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>`,
  cold: `<path d="M12 2.4v19.2M4.2 7.2l15.6 9.6M19.8 7.2 4.2 16.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/><path d="m9.1 4.2 2.9 2.7 2.9-2.7M9.1 19.8l2.9-2.7 2.9 2.7M4.9 10.2l3.4.9M16 12.9l3.1.9M19.1 10.2l-3.4.9M8 12.9l-3.1.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  landslide: `<path d="M2.6 20.6 9 9.4l3.4 5 2.3-3.6 6.7 9.8H2.6Z" fill="currentColor" opacity=".92"/><circle cx="17.2" cy="4.6" r="1.9" fill="currentColor"/><circle cx="13.2" cy="6.8" r="1.3" fill="currentColor" opacity=".8"/><circle cx="20.4" cy="8.6" r="1.1" fill="currentColor" opacity=".7"/><path d="m5.6 14.6 2.4-2.2M8.6 18.2l2.6-2.6" fill="none" stroke="#fff" stroke-width="1.2" stroke-linecap="round" opacity=".5"/>`,
  earthquake: `<path d="M2 17.4h4.6l2.2-3.6 2.8 4.4 2.2-5.4 3.4 4.6h4.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="m12.4 2.2 2.5 2.6-3.4 3.2 1.4 1.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M4 4.4 5.9 6.3M20 4.4l-1.9 1.9M4 21h16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" opacity=".55"/>`,
  grass: `<path d="M5 21c.2-5.3 1.7-9.4 4.5-13.2M9.1 21C9.3 14.8 11 10.3 14.8 6M13.2 21c-.2-4.9.8-8.2 3.1-11M17 21c-.2-3 .4-5.6 2-8.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`,
  bush: `<path d="M12 21v-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="8" cy="11" r="4.7" fill="currentColor"/><circle cx="15.8" cy="10.4" r="5.2" fill="currentColor"/><circle cx="12" cy="6.4" r="3.7" fill="currentColor"/><circle cx="12.3" cy="13.2" r="5" fill="currentColor"/><circle cx="8.8" cy="14.5" r="1" fill="#fff" opacity=".45"/><circle cx="16.6" cy="12.8" r="1.1" fill="#fff" opacity=".35"/>`,
  tree: `<path d="M12 21.5v-6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M12 2.6 6.2 10h3L5.4 15.6h13.2L14.8 10h3L12 2.6Z" fill="currentColor"/><path d="M12 6.4 9.6 10.4h4.8L12 6.4Z" fill="#fff" opacity=".25"/>`,
  mushroom: `<path d="M4.4 11.4C4.4 7.7 7.8 5 12 5s7.6 2.7 7.6 6.4c0 .9-.7 1.6-1.6 1.6H6c-.9 0-1.6-.7-1.6-1.6Z" fill="currentColor"/><path d="M9.4 13.6h5.2l-.6 5.6a1.3 1.3 0 0 1-1.3 1.2h-1.4a1.3 1.3 0 0 1-1.3-1.2l-.6-5.6Z" fill="currentColor" opacity=".55"/><circle cx="9.1" cy="9.3" r="1.2" fill="#fff" opacity=".55"/><circle cx="15" cy="8.4" r=".9" fill="#fff" opacity=".45"/>`,
  rabbit: `<path d="M10.2 8.6C8.7 6.6 8.2 3.7 9.2 2.8c1.2-1 2.3 1.4 2.8 4.2M14.7 7.2c.4-2.9 1.4-5.3 2.7-4.8 1.4.6 1 3.9-.2 5.6" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/><path d="M12.2 8.2c-3 0-5.3 2.1-5.3 5.2 0 4.1 2.5 7 5.4 7s5.4-2.9 5.4-7c0-3.1-2.4-5.2-5.5-5.2Z" fill="currentColor"/><circle cx="10.2" cy="13.1" r="1" fill="#2a2c2b"/><circle cx="14.5" cy="13.1" r="1" fill="#2a2c2b"/><path d="M11.5 16.1c.4.5 1 .5 1.4 0" fill="none" stroke="#2a2c2b" stroke-width=".8" stroke-linecap="round"/>`,
  deer: `<path d="M8.3 10.5 5.6 5.1M7 7.2 3.8 5.6M9.3 4.4 7.1 2.8M15.7 10.5l2.7-5.4M17 7.2l3.2-1.6M14.7 4.4l2.2-1.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M12 7.7c-2.8 0-5.1 2.2-5.1 4.9 0 2.2 1.4 3.5 2.5 4.7.7 1.3.9 2.6.9 4.2h3.4c0-1.6.2-2.9.9-4.2 1.1-1.2 2.5-2.5 2.5-4.7 0-2.7-2.3-4.9-5.1-4.9Z" fill="currentColor"/><circle cx="10" cy="12" r=".9" fill="#2a2c2b"/><circle cx="14" cy="12" r=".9" fill="#2a2c2b"/><path d="M11.1 15.8h1.8" stroke="#2a2c2b" stroke-width=".9" stroke-linecap="round"/>`,
  wolf: `<path d="M5 4.2 8.2 7c1.2-.5 2.5-.8 3.8-.8s2.6.3 3.8.8L19 4.2l-.7 5.1c1 1.1 1.6 2.5 1.6 4 0 4.1-3.4 7-7.9 7s-7.9-2.9-7.9-7c0-1.5.6-2.9 1.6-4L5 4.2Z" fill="currentColor"/><path d="m8.2 14 2.1 1.4L12 13l1.7 2.4 2.1-1.4-1.6 4.2H9.8L8.2 14Z" fill="#fff" opacity=".65"/><circle cx="9.5" cy="11.2" r=".9" fill="#2a2c2b"/><circle cx="14.5" cy="11.2" r=".9" fill="#2a2c2b"/>`,
  elephant: `<ellipse cx="9.6" cy="12.6" rx="6.8" ry="5.2" fill="currentColor"/><circle cx="17" cy="10.6" r="3.5" fill="currentColor"/><path d="M19.7 12.5c.9 1.4.6 3.1-.2 4.5-.5.9-1.4 1.2-2.1 1.9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M6.2 17.4v2.3M12.2 17.4v2.3" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"/><path d="M14.9 8.1c-1.6.4-2.4 1.8-2.1 3.5" fill="none" stroke="#2a2c2b" stroke-width=".9" stroke-linecap="round" opacity=".4"/><circle cx="16.4" cy="9.6" r=".8" fill="#2a2c2b"/>`,
  tiger: `<path d="M5 4.4 8.6 7a7.8 7.8 0 0 1 6.8 0L19 4.4l-.6 4.9c1 1.2 1.6 2.8 1.6 4.5 0 4.4-3.6 7.4-8 7.4s-8-3-8-7.4c0-1.7.6-3.3 1.6-4.5L5 4.4Z" fill="currentColor"/><path d="M7.6 9.2 9.8 11M16.4 9.2 14.2 11M6.9 13.1l2.4.6M17.1 13.1l-2.4.6" fill="none" stroke="#2a2c2b" stroke-width="1.1" stroke-linecap="round" opacity=".7"/><circle cx="9.6" cy="12.4" r="1" fill="#2a2c2b"/><circle cx="14.4" cy="12.4" r="1" fill="#2a2c2b"/><path d="m12 13.6-1 1.3h2l-1-1.3Z" fill="#2a2c2b"/><path d="M9.6 17c.8-.6 1.6-.6 2.4 0 .8-.6 1.6-.6 2.4 0" fill="none" stroke="#2a2c2b" stroke-width="1" stroke-linecap="round"/>`,
  bear: `<circle cx="7.2" cy="6.6" r="2.7" fill="currentColor"/><circle cx="16.8" cy="6.6" r="2.7" fill="currentColor"/><path d="M12 5.2c4.1 0 7.1 2.7 7.1 6.5 0 4.5-3.1 8.1-7.1 8.1s-7.1-3.6-7.1-8.1c0-3.8 3-6.5 7.1-6.5Z" fill="currentColor"/><circle cx="9.5" cy="11.9" r="1" fill="#2a2c2b"/><circle cx="14.5" cy="11.9" r="1" fill="#2a2c2b"/><path d="M12 13.6v1.6M9.6 16.4c.7.6 1.5.9 2.4.9s1.7-.3 2.4-.9" fill="none" stroke="#2a2c2b" stroke-width="1" stroke-linecap="round"/>`,
  snake: `<path d="M7.2 5.4c0 3.4 9.6 3 9.6 7.4 0 3.4-9.6 3-9.6 7.4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="7.2" cy="4.9" r="2.6" fill="currentColor"/><circle cx="6.4" cy="4.4" r=".9" fill="#2a2c2b"/><path d="M4.8 6.8 3 8.4M4.9 7.9l-1.4 1.9" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/>`,
  crocodile: `<path d="M2.6 13.4c2.4-3 6-4.5 9.6-4.5h3.6l3.6-1.5-1 3.4 1.8 1.2-2.8 1.4c-1.2 2.6-3.9 4.3-7.2 4.3-3.4 0-6-1.7-7.6-4.3Z" fill="currentColor"/><path d="m5 14.6 1.7 1.6M8 15.2l1.5 1.7M11.1 15.4l1.4 1.6M14.2 15.3l1.3 1.4" fill="none" stroke="#fff" stroke-width=".9" stroke-linecap="round" opacity=".55"/><circle cx="17.4" cy="12.5" r=".9" fill="#2a2c2b"/>`,
  seedbird: `<path d="M15.6 4.6c2.2 0 3.8 1.4 3.8 3.4 0 3.9-3.6 7.2-7.8 7.2H8.4l-3 2.7.5-3.7C4.9 13 4.2 11.2 4.2 9.4c0-3.1 2.9-5.1 6.7-5.1 1.9 0 3.5.1 4.7.3Z" fill="currentColor"/><circle cx="15.2" cy="8.2" r="1" fill="#2a2c2b"/><path d="M19.2 9 22 7.9l-2.4 2.4" fill="currentColor"/>`,
  hawk: `<path d="M12 8.6c-1.3-2.9-4-4.6-7.4-4.8.6 4 2.6 6.6 6.5 7.7-3.6 1.2-5.9 3.4-7.3 6.4 3.9-.2 6.7-1.7 7.6-3.7.9 2 3.7 3.5 7.6 3.7-1.4-3-3.7-5.2-7.3-6.4 3.9-1.1 5.9-3.7 6.5-7.7-3.4.2-6.1 1.9-7.4 4.8Z" fill="currentColor"/><path d="M12 10.4v6.6M10.3 18.4h3.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>`,
  eraser: `<path d="m4.8 15.2 8.7-8.7a2.2 2.2 0 0 1 3.1 0l2.9 2.9a2.2 2.2 0 0 1 0 3.1l-6.4 6.4H7.7l-2.9-2.9a1.8 1.8 0 0 1 0-.8Z" fill="currentColor" opacity=".9"/><path d="m10.1 9.9 5.2 5.2M5 20h14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>`,
  hand: `<path d="M8.2 11V6.5a1.4 1.4 0 0 1 2.8 0V11m0-1V4.8a1.4 1.4 0 0 1 2.8 0V11m0-1.7a1.4 1.4 0 0 1 2.8 0V13m0-2a1.4 1.4 0 0 1 2.8 0v4.3c0 4-2.6 6.2-6.2 6.2-2.4 0-3.8-.9-5.3-2.7L4 14.7a1.5 1.5 0 0 1 2.3-1.9l1.9 2.1" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
  inspect: `<circle cx="10.6" cy="10.6" r="6.4" fill="none" stroke="currentColor" stroke-width="2"/><path d="m15.4 15.4 4.4 4.4" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><circle cx="10.6" cy="10.6" r="1.9" fill="currentColor"/>`,
  cull: `<circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-dasharray="3.2 3"/><circle cx="12" cy="12" r="4.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 3.2v2.6M12 18.2v2.6M3.2 12h2.6M18.2 12h2.6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>`,
  save: `<path d="M5 4h11l3 3v13H5V4Z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 4v5h8V4M8 20v-6h8v6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>`,
  reset: `<path d="M4 11a8 8 0 1 1 2.3 6.4M4 11V4.8M4 11h6.2" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`,
  info: `<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 10.5v5.2" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="7.6" r="1.1" fill="currentColor"/>`,
  birth: `<path d="M12 20c4.4 0 7-3.1 7-7.2 0-4.3-3.1-7.3-7-9.6-3.9 2.3-7 5.3-7 9.6C5 16.9 7.6 20 12 20Z" fill="currentColor" opacity=".8"/><path d="M9.5 13.2c.8-1.4 2-2.4 3.7-3.1" fill="none" stroke="#fff" stroke-width="1.3" stroke-linecap="round" opacity=".6"/>`,
  death: `<path d="M18.5 4.5C13 4.8 8 7.2 7.1 11.4c-.7 3.4 2.6 5.5 5.3 4.1 4.6-2.3 5.7-6.6 6.1-11Z" fill="currentColor" opacity=".7"/><path d="M5 20c2.3-4.2 5.5-6.6 9.8-8.3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" opacity=".45"/>`,
  hunt: `<path d="M12 21c4.4 0 7-2.3 7-5.8 0-2.7-2-4.6-4.4-4.6-1.3 0-2.3.5-3 .9-.4-2.7-2.1-4.9-4.5-4.9C4.4 6.6 3 9 3 12.2 3 17.5 6.6 21 12 21Z" fill="currentColor" opacity=".8"/><circle cx="7.3" cy="11.2" r="1.3" fill="#fff" opacity=".55"/><circle cx="10" cy="8.3" r="1.1" fill="#fff" opacity=".45"/><circle cx="13.8" cy="8.7" r="1.1" fill="#fff" opacity=".45"/>`,
  weather: `<path d="M6.8 16.5h9.5a4.6 4.6 0 0 0 .4-9.2 6.6 6.6 0 0 0-12.4 1.8 4 4 0 0 0 2.5 7.4Z" fill="currentColor" opacity=".85"/>`,
  nature: `<path d="M5 20c1.8-5.2 5.3-8.8 10.4-11.3M6 14.6c4.5.3 7.1-1.5 8.2-4.2M4 19c-.7-4.6 1.1-8.2 4.7-10.8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  ecology: `<circle cx="12" cy="5.4" r="2.5" fill="currentColor"/><circle cx="5.4" cy="17.4" r="2.5" fill="currentColor"/><circle cx="18.6" cy="17.4" r="2.5" fill="currentColor"/><path d="M12 7.9 6.6 15M12 7.9l5.4 7.1M7.9 17.4h8.2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  milestone: `<path d="M6 2.8v18.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M6 3.6h11.4l-2.2 3.6 2.2 3.6H6V3.6Z" fill="currentColor"/>`,
  clock: `<circle cx="12" cy="12" r="8.8" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 7v5.5l3.5 2.1" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  chevron: `<path d="m9 5 7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
  heart: `<path d="M12 21S3.5 15.7 3.5 9.4A4.6 4.6 0 0 1 12 6.6a4.6 4.6 0 0 1 8.5 2.8C20.5 15.7 12 21 12 21Z" fill="currentColor"/>`,
  paw: `<ellipse cx="6.5" cy="9" rx="2.1" ry="2.7" fill="currentColor"/><ellipse cx="11" cy="6.5" rx="2.1" ry="2.7" fill="currentColor"/><ellipse cx="16" cy="7.3" rx="2.1" ry="2.7" fill="currentColor"/><ellipse cx="19.2" cy="11.4" rx="1.9" ry="2.4" fill="currentColor"/><path d="M7.4 17.6c0-2.7 2.2-4.5 4.8-4.5s4.8 1.8 4.8 4.5c0 2.2-2 3.3-4.8 3.3s-4.8-1.1-4.8-3.3Z" fill="currentColor"/>`,
  trails: `<path d="M3.8 18.8c4.6 0 4.1-5.1 8.2-5.1s3.6-5.1 7.8-5.1" fill="none" stroke="currentColor" stroke-width="1.9" stroke-dasharray="2.4 2.9" stroke-linecap="round"/><circle cx="3.9" cy="18.8" r="1.9" fill="currentColor"/><circle cx="20" cy="8.6" r="1.9" fill="currentColor"/>`,
  foodweb: `<circle cx="12" cy="4.9" r="2.6" fill="currentColor"/><circle cx="4.9" cy="17.6" r="2.6" fill="currentColor"/><circle cx="19.1" cy="17.6" r="2.6" fill="currentColor"/><path d="M12 7.5 6.5 15.4M12 7.5l5.5 7.9M7.5 17.6h9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  timeline: `<path d="M6.2 3.8v16.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="6.2" cy="7" r="2" fill="currentColor"/><circle cx="6.2" cy="12" r="2" fill="currentColor"/><circle cx="6.2" cy="17" r="2" fill="currentColor"/><path d="M11 7h9M11 12h9M11 17h6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>`,
  download: `<path d="M12 3.4v10.4M8.2 10.2 12 14l3.8-3.8M4.6 17.4v2.4h14.8v-2.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`,
  upload: `<path d="M12 14.4V4M8.2 7.8 12 4l3.8 3.8M4.6 17.4v2.4h14.8v-2.4" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>`,
  trash: `<path d="M4.6 6.6h14.8M9.6 6.6V4.2h4.8v2.4M6.4 6.6 7.4 20h9.2l1-13.4M10 10.2v6.2M14 10.2v6.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`,
  check: `<path d="m4.8 12.6 4.9 5 9.5-11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  arrow: `<path d="M3.6 12h16M14 6.6l5.6 5.4L14 17.4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`,
};

export function icon(name: IconName, className = ''): string {
  return `<svg class="icon ${className}" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">${icons[name]}</svg>`;
}

export function setIconElements(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-icon]').forEach((element) => {
    const name = element.dataset.icon as IconName | undefined;
    if (!name || !(name in icons)) return;
    element.innerHTML = icon(name);
  });
}

export const speciesIcons: Record<SpeciesId, IconName> = {
  grass: 'grass',
  bush: 'bush',
  tree: 'tree',
  mushroom: 'mushroom',
  rabbit: 'rabbit',
  deer: 'deer',
  wolf: 'wolf',
  elephant: 'elephant',
  tiger: 'tiger',
  bear: 'bear',
  snake: 'snake',
  crocodile: 'crocodile',
  seedbird: 'seedbird',
  hawk: 'hawk',
};

export const disasterIcons: Record<DisasterType, IconName> = {
  fire: 'flame',
  drought: 'drought',
  flood: 'flood',
  disease: 'disease',
  heat: 'heat',
  cold: 'cold',
  landslide: 'landslide',
  earthquake: 'earthquake',
};

export const weatherIcons = {
  clear: 'sun',
  rain: 'rain',
  fog: 'fog',
  wind: 'wind',
} as const;

/** Icons used by event rows, keyed by simulation event kind. */
export const eventIcons = {
  birth: 'birth',
  death: 'death',
  hunt: 'hunt',
  disaster: 'flame',
  weather: 'weather',
  nature: 'nature',
  ecology: 'ecology',
  milestone: 'milestone',
} as const;
