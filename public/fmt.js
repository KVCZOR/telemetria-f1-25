// Formatowanie, jednostki i słowniki (nazwy torów, sesji, mieszanek itd.)

export const cfg = { speed: 'kmh', temp: 'c', press: 'psi', flipMap: false };

export const MINUS = '−';

export const U = {
  speed: (kmh) => Math.round(cfg.speed === 'mph' ? kmh * 0.621371 : kmh),
  speedUnit: () => (cfg.speed === 'mph' ? 'mph' : 'km/h'),
  temp: (c) => Math.round(cfg.temp === 'f' ? (c * 9) / 5 + 32 : c),
  tempUnit: () => (cfg.temp === 'f' ? '°F' : '°C'),
  press: (psi) => {
    if (cfg.press === 'bar') return (psi * 0.0689476).toFixed(2);
    if (cfg.press === 'kpa') return String(Math.round(psi * 6.89476));
    return psi.toFixed(1);
  },
  pressUnit: () => (cfg.press === 'bar' ? 'bar' : cfg.press === 'kpa' ? 'kPa' : 'psi'),
};

// 1:23.456 albo 23.456
export function lapTime(ms) {
  if (!ms || ms <= 0) return '-:--.---';
  const m = Math.floor(ms / 60000);
  const s = (ms % 60000) / 1000;
  return m > 0 ? `${m}:${s.toFixed(3).padStart(6, '0')}` : s.toFixed(3);
}

// różnica w sekundach z znakiem: +0.123 / −0.123
export function signed(sec, digits = 3) {
  if (sec == null || Number.isNaN(sec)) return '-.---';
  const a = Math.abs(sec).toFixed(digits);
  return `${sec < 0 ? MINUS : '+'}${a}`;
}

export function gapMs(ms) {
  if (!ms || ms <= 0) return '–';
  const s = ms / 1000;
  return s >= 60 ? `+${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}` : `+${s.toFixed(3)}`;
}

export function mmss(sec) {
  if (sec == null || sec < 0) return '–:––';
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

// Zapas paliwa w okrążeniach. Gra podaje „paliwo w okrążeniach (wartość z MFD)”, co zależnie od wersji bywa
// pełną liczbą okrążeń albo już zapasem względem dystansu. Wybieramy interpretację zgodną z szacunkiem kg / spalanie.
export function fuelMargin(fuelLaps, fuelKg, burn, need) {
  const asAbs = fuelLaps - need, asDelta = fuelLaps;
  const est = burn > 0 && fuelKg > 0 ? fuelKg / burn : NaN;
  if (!Number.isFinite(est)) return fuelLaps > need * 0.5 ? asAbs : asDelta;
  return Math.abs(fuelLaps - est) <= Math.abs(fuelLaps + need - est) ? asAbs : asDelta;
}

export const COMP = {
  16: { n: 'S', c: '#ff5a5f', name: 'Miękka' },
  17: { n: 'M', c: '#ffd23f', name: 'Średnia' },
  18: { n: 'H', c: '#f1f5f9', name: 'Twarda' },
  7: { n: 'I', c: '#2ee6a6', name: 'Przejściowa' },
  8: { n: 'W', c: '#4d9bff', name: 'Deszczowa' },
};

// Zespoły wg identyfikatorów z gry (F1 25). Kolory przybliżone; w ustawieniach można podać własny.
export const TEAMS = {
  0: { n: 'Mercedes', c: '#27f4d2' }, 1: { n: 'Ferrari', c: '#e8002d' }, 2: { n: 'Red Bull Racing', c: '#3671c6' },
  3: { n: 'Williams', c: '#1868db' }, 4: { n: 'Aston Martin', c: '#229971' }, 5: { n: 'Alpine', c: '#00a1e8' },
  6: { n: 'Racing Bulls', c: '#6692ff' }, 7: { n: 'Haas', c: '#b6babd' }, 8: { n: 'McLaren', c: '#ff8000' },
  9: { n: 'Kick Sauber', c: '#52e252' },
};
export const TEAM_COLOR = Object.fromEntries(Object.entries(TEAMS).map(([k, v]) => [k, v.c]));
export const NEUTRAL = '#d5dae2';

export const SESSION_TYPE = {
  0: 'Nieznana', 1: 'Trening 1', 2: 'Trening 2', 3: 'Trening 3', 4: 'Krótki trening',
  5: 'Kwalifikacje 1', 6: 'Kwalifikacje 2', 7: 'Kwalifikacje 3', 8: 'Krótkie kwalifikacje', 9: 'Kwalifikacje (1 okr.)',
  10: 'Sprint Shootout 1', 11: 'Sprint Shootout 2', 12: 'Sprint Shootout 3', 13: 'Krótki Shootout', 14: 'Shootout (1 okr.)',
  15: 'Wyścig', 16: 'Wyścig 2', 17: 'Wyścig 3', 18: 'Time Trial',
};
export const isRace = (t) => t >= 15 && t <= 17;

export const WEATHER = ['Pogodnie', 'Lekkie chmury', 'Pochmurno', 'Lekki deszcz', 'Ulewa', 'Burza'];

export const TRACK = {
  0: 'Melbourne', 1: 'Paul Ricard', 2: 'Szanghaj', 3: 'Sakhir', 4: 'Barcelona', 5: 'Monako', 6: 'Montreal', 7: 'Silverstone',
  8: 'Hockenheim', 9: 'Hungaroring', 10: 'Spa', 11: 'Monza', 12: 'Singapur', 13: 'Suzuka', 14: 'Abu Zabi', 15: 'Austin',
  16: 'Interlagos', 17: 'Red Bull Ring', 18: 'Soczi', 19: 'Meksyk', 20: 'Baku', 21: 'Sakhir (krótki)', 22: 'Silverstone (krótki)',
  23: 'Austin (krótki)', 24: 'Suzuka (krótki)', 25: 'Hanoi', 26: 'Zandvoort', 27: 'Imola', 28: 'Portimão', 29: 'Dżudda',
  30: 'Miami', 31: 'Las Vegas', 32: 'Losail', 39: 'Silverstone (rewers)', 40: 'Red Bull Ring (rewers)', 41: 'Zandvoort (rewers)',
};

export const ERS_MODE = ['Wyłączony', 'Średni', 'Okrążenie', 'Wyprzedzanie'];
export const FUEL_MIX = ['Ubogi', 'Standard', 'Bogaty', 'Maksymalny'];
export const SC_STATUS = ['', 'SC', 'VSC', 'Formacja'];

// kary i przewinienia (pakiet zdarzeń PENA): rodzaj kary i powód, tylko najczęstsze pozycje
export const PEN_TYPE = {
  0: 'Przejazd przez aleję', 1: 'Stop & go', 2: 'Kara na starcie', 4: 'Kara czasowa', 5: 'Ostrzeżenie', 6: 'Dyskwalifikacja',
  9: 'Przepisy oponowe', 10: 'Okrążenie unieważnione', 11: 'Unieważnione to i następne okrążenie', 14: 'Unieważnione to i poprzednie okrążenie', 17: 'Czarna flaga',
};
export const INFRINGE = {
  3: 'duża kolizja', 4: 'kolizja', 5: 'nieoddana pozycja po kolizji', 6: 'nieoddana pozycja po kolizji',
  7: 'ścięcie zakrętu (zysk czasu)', 8: 'wyprzedzanie poza torem', 9: 'wyprzedzanie poza torem', 10: 'przekroczona linia wyjazdu z alei',
  11: 'niebieskie flagi', 12: 'żółte flagi', 17: 'przekroczenie prędkości w alei', 21: 'wielokrotne ostrzeżenia', 22: 'grozi dyskwalifikacja',
  25: 'ścięcie zakrętu', 26: 'wyjazd poza tor', 27: 'limity toru', 28: 'limity toru', 29: 'limity toru', 30: 'jazda po bandzie',
  34: 'falstart', 35: 'kolizja z samochodem bezpieczeństwa', 36: 'wyprzedzanie pod SC', 37: 'za szybko pod SC', 38: 'za szybko pod VSC',
  43: 'za duża strata do samochodu bezpieczeństwa', 52: 'nieuprawniony zysk czasu',
};

export function eventText(ev, nameOf) {
  const n = (i) => nameOf(i);
  switch (ev.c) {
    case 'FTLP': return `Najszybsze okrążenie: ${n(ev.a)} ${lapTime(Math.round(ev.v * 1000))}`;
    case 'OVTK': return `${n(ev.a)} wyprzedza ${n(ev.b)}`;
    case 'COLL': return `Kolizja: ${n(ev.a)} i ${n(ev.b)}`;
    case 'RTMT': return `Wycofanie: ${n(ev.a)}`;
    case 'RCWN': return `Zwycięzca: ${n(ev.a)}`;
    case 'SCAR': return ev.p === 2 ? (ev.q === 0 ? 'Wirtualny samochód bezpieczeństwa' : 'VSC kończy się') : (ev.q === 0 ? 'Samochód bezpieczeństwa na torze' : ev.q === 1 ? 'Samochód bezpieczeństwa zjeżdża' : 'Samochód bezpieczeństwa');
    case 'PENA': {
      const why = INFRINGE[ev.q];
      if (ev.p === 5) return `Ostrzeżenie: ${n(ev.a)}${why ? ` (${why})` : ''}`;
      if (ev.p >= 10 && ev.p <= 15) return `Okrążenie unieważnione: ${n(ev.a)}${why ? ` (${why})` : ''}`;
      return `${PEN_TYPE[ev.p] || 'Kara'}: ${n(ev.a)}${ev.p === 4 && ev.v && ev.v < 255 ? ` +${ev.v} s` : ''}${why ? ` (${why})` : ''}`;
    }
    case 'RDFL': return 'Czerwona flaga';
    case 'DTSV': return `Przejazd przez aleję: ${n(ev.a)}`;
    case 'SGSV': return `Stop-go odbyty: ${n(ev.a)}`;
    case 'SPTP': return `Pułapka prędkości: ${n(ev.a)} ${U.speed(ev.v)} ${U.speedUnit()}`;
    case 'SSTA': return 'Start sesji';
    case 'SEND': return 'Koniec sesji';
    case 'CHQF': return 'Flaga w szachownicę';
    case 'LGOT': return 'Światła zgasły';
    case 'STLG': return `Światła startowe: ${ev.a}`;
    case 'FLBK': return 'Użyto flashbacku';
    default: return ev.c;
  }
}

// kolory wg progów
export const tyreTempColor = (c) => (c < 70 ? '#6ea8ff' : c < 80 ? '#22d3ee' : c <= 105 ? '#2ee6a6' : c <= 115 ? '#ffd23f' : '#ff5a5f');
export const brakeTempColor = (c) => (c < 300 ? '#6ea8ff' : c <= 800 ? '#2ee6a6' : c <= 1000 ? '#ffd23f' : '#ff5a5f');
export const wearColor = (p) => (p < 40 ? '#2ee6a6' : p < 60 ? '#ffd23f' : p < 75 ? '#ff9f43' : '#ff5a5f');
export const dmgColor = (p) => (p < 15 ? '#2ee6a6' : p < 40 ? '#ffd23f' : p < 70 ? '#ff9f43' : '#ff5a5f');
