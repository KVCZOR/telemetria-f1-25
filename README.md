# Telemetria F1 25

Drugi ekran do gry F1 25 na iPada lub komputer. W czasie jazdy pokazuje czasy, opony, paliwo i rywali, a po wyścigu przygotowuje raport z wnioskami.

![Ekran wyścigu: odległość do rywali, czasy okrążeń, opony i klasyfikacja](docs/img/wyscig.webp)

| Strategia | Analiza |
| --- | --- |
| ![Plan postojów i komunikat o zjeździe rywala](docs/img/strategia.webp) | ![Wykres telemetrii, mapa toru i uszkodzenia](docs/img/analiza.webp) |

![Raport z prawdziwego wyścigu na Imoli](docs/img/raport.webp)

## Uruchomienie bez gry

Potrzebny jest tylko [Node.js](https://nodejs.org) 18 lub nowszy. Nie ma zależności do zainstalowania.

```bash
npm run demo
```

Potem otwórz <http://localhost:8080>. Wbudowany symulator jeździ wyścig i wysyła takie same pakiety jak gra.

## Podłączenie gry

1. Uruchom `npm start` na komputerze w tej samej sieci co iPad. Na Windowsie wystarczy raz kliknąć `windows\Zainstaluj.bat`, a potem ikonę Telemetry na pulpicie.
2. W grze włącz telemetrię UDP: adres komputera (albo `127.0.0.1`, gdy gra działa na tym samym), port `20777`, format `2025`.
3. Na iPadzie otwórz adres, który pokazuje okno serwera.

Ustawienia, opis widżetów, sposób liczenia strategii i uruchomienie na własnym serwerze są w [instrukcji](docs/instrukcja.md).

## Co potrafi

- 31 widżetów na dowolnie układanych ekranach: wyścig, kwalifikacje, trening, strategia i analiza.
- Komunikaty o samochodzie bezpieczeństwa, karach, zużyciu opon, deszczu i zjazdach rywali.
- Plan postojów, prognoza pozycji po zjeździe, zapas paliwa i bilans baterii do mety.
- Analiza każdego zakrętu: strata czasu, punkt hamowania, prędkość minimalna i wskazówka.
- Raport po wyścigu do wydruku lub zapisania jako PDF.
- Nagrywanie i odtwarzanie sesji, żeby sprawdzać poprawki na prawdziwych danych bez uruchamiania gry.

## Jak jest zbudowana

```
gra F1 25 ──UDP──▶ lib/parser.js ──▶ lib/analysis.js ──▶ server.js ──SSE──▶ public/ (przeglądarka)
                   pakiety gry       lib/corners.js      wysyłka na żywo     widżety, komunikaty, raport
```

| Plik | Za co odpowiada |
| --- | --- |
| `server.js` | odbiór UDP, strona i wysyłka danych na żywo, filtr adresów IP, zapis układu i raportów |
| `lib/parser.js` | zamiana pakietów gry na stan wyścigu |
| `lib/analysis.js` | tempo, stinty, strata w alei, paliwo i bateria do mety, podsumowanie wyścigu |
| `lib/corners.js` | wykrywanie zakrętów z geometrii toru i porównanie przejazdów |
| `public/app.js` | strumień danych, układ ekranów, edycja i ustawienia |
| `public/widgets.js`, `strategy.js`, `engineer.js` | widżety |
| `public/alerts.js` | kolejka komunikatów |
| `public/report.js` | raport po wyścigu |
| `tools/sim.js` | symulator gry do trybu demo i testów |
| `tools/record.js` | nagrywanie i odtwarzanie pakietów |
| `windows/` | instalator i skrót na pulpit |

Przeglądarka tylko wyświetla. Wszystkie obliczenia są po stronie serwera i działają tylko wtedy, gdy ktoś ma otwartą stronę.

## Testy

```bash
npm test
```

Testy porównują wyniki z tym, co „naprawdę” zrobił symulator: stratę w alei, degradację opon, czas tracony w zakrętach, prognozę paliwa i kolejność komunikatów. Uruchamiają się przy każdej zmianie.

Z prawdziwą grą aplikacja była używana w kilkunastu sesjach od października do listopada 2026. Zapisane raporty pokazały dwa błędy, których symulator nie mógł wykryć: gracz znikał z listy aut, a okrążenia z pit stopami były przesunięte o jedno. Oba są poprawione i mają testy.

## Mój udział i udział AI

Wygląd, zakres modułów, zawartość raportu, analiza błędów i testy w grze to moje decyzje i praca. Kod napisał Claude.

## Licencja i znaki towarowe

Kod możesz obejrzeć i uruchomić u siebie. Pozostałe prawa zastrzeżone. Fonty Barlow mają licencję SIL OFL (`public/fonts/OFL-Barlow.txt`).

To nieoficjalny projekt hobbystyczny, niezwiązany z EA, Codemasters ani Formułą 1. Repozytorium nie zawiera logo zespołów ani serii.
