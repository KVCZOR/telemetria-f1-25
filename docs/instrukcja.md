# Instrukcja

Szczegóły dla osób, które chcą używać aplikacji z grą. Szybki start jest w [README](../README.md).

## Windows: ikona na pulpicie

Serwer działa na komputerze w twojej sieci domowej, a iPad łączy się z nim przez to samo Wi-Fi.

**Jednorazowo:** rozpakuj ZIP w stałe miejsce (np. `C:\F1-telemetry`; przed rozpakowaniem kliknij ZIP prawym przyciskiem → Właściwości → „Odblokuj”), uruchom `windows\Zainstaluj.bat`. Instalator:
- zainstaluje Node.js, jeśli go nie ma (przez `winget`),
- doda reguły zapory dla portów 8080 TCP i 20777 UDP **tylko dla sieci lokalnej**,
- utworzy na pulpicie ikonę **Telemetry**.

**Przed każdą grą:** kliknij ikonę Telemetry. Okno pokazuje adres dla iPada (np. `http://192.168.0.15:8080`). Zamknięcie okna wyłącza telemetrię.

**Ustawienia w grze (raz):** UDP IP = `127.0.0.1` (gra na tym samym komputerze) albo adres komputera z okna launchera (gra na konsoli), port 20777, UDP Format 2025.

Warto wiedzieć:
- Adres komputera może się zmieniać. Jeśli gra jest na konsoli albo chcesz mieć stały adres w iPadzie, ustaw w routerze rezerwację DHCP dla komputera. Bez niej możesz też spróbować adresu `http://NAZWA-KOMPUTERA.local:8080` (działa na większości sieci, ale nie na wszystkich).
- Windows SmartScreen może ostrzec przy pierwszym uruchomieniu pliku `.bat` („Więcej informacji” → „Uruchom mimo to”). Pliki są zwykłym tekstem, możesz je otworzyć w Notatniku.
- Jeśli folder przeniesiesz, uruchom `Zainstaluj.bat` ponownie (skrót wskazuje stare miejsce).

## Własny serwer

### a) Pliki i uruchomienie

```bash
# na VPS (Debian/Ubuntu), Node 18+
sudo useradd -r -s /usr/sbin/nologin f1telemetry
sudo mkdir -p /opt/f1-telemetry && sudo chown f1telemetry: /opt/f1-telemetry
# skopiuj tu zawartość tego folderu (scp / rsync), potem:
sudo cp /opt/f1-telemetry/f1-telemetry.service /etc/systemd/system/
sudo nano /etc/systemd/system/f1-telemetry.service    # wpisz swoje IP w ALLOW_IPS i GAME_IPS
sudo systemctl daemon-reload && sudo systemctl enable --now f1-telemetry
```

### b) Ograniczenie dostępu do twoich adresów IP (dwie warstwy)

1. **Zapora (zalecane, podstawowa ochrona).** Twoje publiczne IP sprawdzisz na <https://ifconfig.me> z komputera lub iPada w domowym Wi-Fi. Zwykle iPad i komputer mają to samo IP publiczne.

   ```bash
   sudo ufw default deny incoming
   sudo ufw allow OpenSSH                                    # lub ogranicz SSH do swojego IP
   sudo ufw allow from 203.0.113.10 to any port 8080 proto tcp    # WWW dla iPada i komputera
   sudo ufw allow from 203.0.113.10 to any port 20777 proto udp   # telemetria z gry
   sudo ufw enable
   ```
   Jeśli iPad bywa też poza domem (LTE), jego IP jest inne. Dodaj drugą regułę albo użyj Tailscale (niżej).

2. **Aplikacja.** `ALLOW_IPS` (kto może otwierać stronę) i `GAME_IPS` (skąd przyjmujemy UDP). Obie przyjmują listę po przecinku: `203.0.113.3,192.168.0.0/16`. Jeśli `ALLOW_IPS` nie jest ustawione, serwer wpuszcza tylko sieci prywatne i localhost, więc z internetu nikt się nie połączy.

### c) Ustawienia w grze (F1 25 → Ustawienia → Telemetria)

| Ustawienie | Wartość |
|---|---|
| UDP Telemetry | Włączone |
| UDP Broadcast Mode | Wyłączone |
| UDP IP Address | publiczny adres IP VPS |
| UDP Port | 20777 |
| UDP Send Rate | 30 Hz (60 Hz też działa) |
| **UDP Format** | **2025** (inny format = ostrzeżenie w pasku aplikacji) |
| Your Telemetry | Public, jeśli brakuje danych |

### d) iPad

1. Safari → `http://ADRES_VPS:8080`.
2. Udostępnij → **Dodaj do ekranu głównego**. Aplikacja startuje pełnoekranowo, bez paska Safari.
3. Ustawienia iPada → Ekran i jasność → Automatyczna blokada → **Nigdy** (bez HTTPS przeglądarka nie pozwala aplikacji blokować uśpienia).

Pasek u góry pokazuje stan: czerwony = brak połączenia z serwerem, żółty = serwer działa, ale gra nic nie wysyła, zielony = dane na żywo.

## Dostosowanie ekranu

- **Edytuj układ**: przeciągaj widżety (przyciąganie do siatki 12×8), zmieniaj rozmiar żółtym uchwytem w rogu, **Opcje** zmieniają zawartość widżetu (np. które dane opon pokazać), **Usuń** je zdejmuje.
- **Dodaj widżet**: 26 gotowych widżetów (światła obrotów, bieg i prędkość, pedały, czasy z deltą, opony, hamulce, paliwo, ERS, klasyfikacja, mapa toru, siły G, wykres przebiegu, uszkodzenia, historia okrążeń, zdarzenia, sesja i pogoda z prognozą, odstępy, pozycja, cztery widżety strategii i cztery widżety „inżyniera” opisane niżej).
- **Strony**: dowolna liczba, np. osobna na wyścig i na kwalifikacje.
- **Ustawienia**: km/h lub mph, °C lub °F, psi/bar/kPa, jasność, eksport i import układu jako tekst JSON.
- **Zespół i tło** (Ustawienia → Zespół): kolor zespołu wybierasz ręcznie, bierzesz z gry („Z gry”) albo ustawiasz własny. Kolor zespołu oznacza tylko twoje auto i elementy wyboru (pasek u góry, aktywna zakładka, twój wiersz w tabelach, kropka na mapie); kolory danych (gaz/hamulec, lepiej/gorzej, mieszanki, temperatury) są zawsze te same, żeby dało się je czytać odruchowo. W tle jest domyślnie twój numer startowy. Możesz też wgrać własny plik logo dla każdego zespołu (PNG, SVG, WebP, JPG do 1,5 MB). Serwer zapisuje go w `data/logos/`, więc wystarczy wgrać raz, a pojawi się na wszystkich urządzeniach. Aplikacja nie zawiera logo zespołów, bo to znaki towarowe. Kolory zespołów są przybliżone.
- Układ zapisuje się na serwerze (`data/layout.json`) i synchronizuje między iPadem a komputerem. Możesz go ułożyć myszką na komputerze, a iPad pobierze go w ciągu ok. 30 s. Synchronizację wyłączysz w Ustawieniach.
- Mapa toru rysuje się sama po pierwszym ważnym okrążeniu i jest zapamiętywana na serwerze dla danego toru (z numerami zakrętów).
- Delta pokazuje różnicę do twojego najlepszego **ważnego** okrążenia w tej sesji, mierzoną co 10 m toru.

## Komunikaty, paliwo, opony i zakręty

**Komunikaty.** Gdy dzieje się coś, na co trzeba zareagować, u góry ekranu, w miejscu paska z zakładkami, pojawia się baner (dotknięcie go zamyka), a wokół ekranu zapala się ramka w kolorze komunikatu. Baner zasłania tylko nawigację, nigdy dane, a widżet, którego sprawa dotyczy, miga na żółto lub czerwono. Wszystkie bieżące sytuacje, liczniki ostrzeżeń i kar oraz historia ostatnich komunikatów są w widżecie **Komunikaty**.

| Sytuacja | Baner | Miga |
|---|---|---|
| Safety car / VSC (z kosztem zjazdu w tej chwili), koniec neutralizacji, czerwona flaga | tak | Pit wall |
| Nowa kara czasowa, nieodbyty przejazd przez aleję lub stop & go | tak | – |
| Ostrzeżenie (także za limity toru) z licznikiem „do kary”, jeśli ustawisz próg | tak | – |
| Zużycie opon blisko progu (60%) i powyżej (70%), opony „siadają” (gwałtowny spadek tempa) | tak | Opony, Stinty, Komplety |
| Przegrzane opony (średnia temp. powierzchni > 112°C przez kilka sekund) | nie | Opony |
| Niedobór paliwa do mety, z celem oszczędzania w kg/okr. (tylko wyścig, od 3. okrążenia) | tak | Paliwo, Paliwo i ERS |
| Rywal do 3 pozycji przed lub za tobą zjeżdża do alei: gdzie wyjedzie względem ciebie, przy małym odstępie podpowiedź undercut / overcut | tak | Pit wall, Klasyfikacja |
| Deszcz w prognozie w ciągu 20 min (albo przejaśnienie, gdy jest mokro) | tak | Sesja |
| Uszkodzone przednie skrzydło (≥ 25%) lub podłoga / dyfuzor | skrzydło tak | Uszkodzenia |

Każda sytuacja trafia na baner tylko raz (gdy się zaczyna albo gdy się pogarsza), a ważniejsze komunikaty wyprzedzają mniej ważne w kolejce. Po otwarciu strony w trakcie sesji stare kary i ostrzeżenia nie są pokazywane jako nowe. Ustawienia → Komunikaty: wyłączenie banera, wyłączenie migania i próg „kara za limity toru co N ostrzeżeń”. Gra nie wysyła, po ilu ostrzeżeniach daje karę (zależy to od ustawień sesji), dlatego próg ustawiasz sam; domyślnie licznik „do kary” jest wyłączony. Przycisk „Pokaż przykładowy baner” pokazuje, jak to wygląda.

**Paliwo i ERS do mety.** Zapas paliwa na mecie w okrążeniach i konkretny cel: „oszczędzaj 0,08 kg/okr. (5%)” albo „możesz spalać do 1,82 kg/okr.”. Bateria: poziom, bilans na okrążenie (odzysk − zużycie, średnia z 3 okrążeń), prognoza na mecie albo za ile okrążeń się wyczerpie. Poza wyścigiem: na ile okrążeń starczy paliwa.

**Komplety opon.** Wszystkie komplety z gry (pakiet Tyre Sets): zużycie, pozostałe życie w okrążeniach, różnica tempa względem założonego, komplet założony i polecany na zjazd: najszybszy, który dojedzie do mety (a jeśli żaden nie dojedzie, ten z najdłuższym życiem i informacja, że trzeba planować kolejny postój). Identyczne nowe komplety są zgrupowane („Twarda ×2”).

**Zakręty** (strona **Trening**, działa w każdej sesji). Zakręty są wykrywane z **geometrii toru**: z pozycji auta (pakiet Motion) liczona jest krzywizna toru jazdy, a zakrętem jest każdy łuk o zmianie kierunku ≥ ~19° (także szybkie łuki i szykany pokonywane bez hamowania, oznaczone „bez ham.”). Definicje zakrętów zapisują się per tor w `data/tracks/`, więc numeracja jest stała między sesjami, a mapa toru przychodzi z serwera na każde urządzenie. Okrążenie jest podzielone na odcinki „zakręt + prosta za nim” (granica w punkcie najwyższej prędkości przed kolejnym hamowaniem), więc suma odcinków = czas okrążenia. Dla każdego zakrętu: strata ostatniego okrążenia do najlepszego przejazdu, prędkość minimalna, punkt hamowania, punkt pełnego gazu, prędkość wyjścia, wskazówka i wykres prędkości. W wyścigu pomijane są okrążenie 1 i okrążenia pod SC/VSC. Gdy numeracja zakrętów wygląda źle, usuń plik toru z `data/tracks/` (powstanie ponownie po jednym okrążeniu).

**Porównania z najlepszym okrążeniem:** **Delta** (duża delta z paskiem, przewidywany czas okrążenia), **Mini-sektory** (pasek odcinków jak w transmisji: fiolet = najlepszy w sesji, zielony = szybciej niż twoje najlepsze, żółty = wolniej; te same kolory na mapie toru), **Pojedynek** (wyścig: odstęp do auta przed i za, trend z ostatnich okrążeń, kiedy DRS, opony rywala z ich zużyciem, stan jego baterii i uszkodzenie skrzydła, jeśli gra je podaje, jego ostatnie okrążenie), **Porównanie okrążeń** (prędkość ostatniego i najlepszego okrążenia po dystansie oraz narastająca strata, z numerami zakrętów).

**Strony według sesji.** Strony mają przypisany rodzaj sesji (w edycji układu przycisk „Sesja: …”). Gdy gra zmieni sesję na wyścig, kwalifikacje albo trening, iPad sam przełącza się na właściwą stronę (Ustawienia → To urządzenie). W trakcie sesji możesz ręcznie zmieniać strony, nic się nie przełączy, dopóki sesja się nie zmieni.

Strony **Trening** i **Strategia** są w nowych instalacjach od razu; przy własnym układzie dodasz je w Ustawieniach → Układ.

## Analiza strategii

Strona **Strategia** (nowe instalacje mają ją od razu; jeśli masz już własny układ, dodasz ją w Ustawieniach → „Dodaj stronę Strategia”) oraz przycisk **Raport** na pasku.

| Widżet | Co pokazuje |
|---|---|
| **Tempo (5 okrążeń)** | Średnia z 5 czystych okrążeń po korekcie na paliwo, różnica względem poprzednich 5, trend w s/okr. (nachylenie liczone odpornie na pojedyncze wolne okrążenia) i werdykt: stabilnie / tempo rośnie / wyraźna degradacja / opony siadają. Wykres ostatnich 12 okrążeń oraz porównanie tempa z autem przed i za tobą (ile okrążeń do dogonienia, do zasięgu DRS) |
| **Stinty i opony** | Tabela twoich stintów (mieszanka, okrążenia, tempo, degradacja), tempo zużycia opon w %/okr., prognoza okrążeń do progu zużycia (domyślnie 70%) i ostrzeżenie, jeśli nie starczy do mety, oraz degradacja każdej mieszanki policzona z całej stawki |
| **Strategia stawki** | Oś okrążeń z mieszankami i postojami wszystkich aut (jak grafika opon w transmisji) |
| **Pit wall** (tylko wyścig) | Strata przy zjeździe teraz, przewidywana pozycja po zjeździe z autami przed i za miejscem wyjazdu, alert przy SC/VSC (zjazd tańszy o połowę lub o ok. 40%), heurystyczne okna undercutu |
| **Plan postojów** (tylko wyścig) | Porównanie dojechania do mety bez postoju, z jednym i z dwoma postojami: najlepsze okrążenie zjazdu i komplet, liczone z degradacji mieszanek w stawce, straty w alei i kompletów z gry. To szacunek: nie uwzględnia ruchu ani przepisu o dwóch mieszankach |
| **Raport po wyścigu** | Przycisk „Raport” na pasku. Po sesji **dojechanej do końca** otwiera się sam po kilku sekundach (można to wyłączyć w Ustawieniach → To urządzenie). Szczegóły niżej |

### Raport po wyścigu

Raport powstaje i otwiera się sam tylko po pełnej sesji: w wyścigu po dojechaniu do mety, na treningu i w kwalifikacjach po upływie czasu sesji. Gra wysyła sygnał końca sesji także przy „Powtórz sesję” i wyjściu do menu, ale taka sesja nie jest zapisywana ani pokazywana (zmienna `SAVE_PARTIAL=1` przywraca zapisywanie przerwanych sesji; są wtedy oznaczone jako niepełne). Raport z trwającej sesji nadal otworzysz ręcznie przyciskiem „Raport”.

Pełnoekranowa odprawa, jak po wyścigu w zespole. Sekcje przełączasz u góry, a raport zapisuje się w `data/sessions/` (ostatnie 40 sesji do wyboru z listy).

- **Przegląd**: wynik i pozycje, tempo w stawce, najlepsze okrążenie i jego miejsce w wyścigu, powtarzalność, pit stopy, wyprzedzenia oraz wnioski oznaczone kolorem (zielony: mocna strona, czerwony: do poprawy).
- **Tempo**: wykres czasów okrążeń po korekcie na paliwo na tle mediany stawki, z zaznaczonymi neutralizacjami, zjazdami, nieważnymi okrążeniami i mieszankami. Pod spodem tabela stintów.
- **Wyścig**: strata do zwycięzcy na koniec każdego okrążenia (top 10 i ty) oraz wykres pozycji okrążenie po okrążeniu.
- **Rywale**: skąd wzięła się różnica do zwycięzcy, auta przed i auta za tobą, rozbita na start, pit stopy, neutralizacje i samo tempo na torze (suma składowych = różnica łącznego czasu).
- **Pit stopy**: każdy zjazd z mieszankami, stratą czasu i pozycją przed zjazdem, po wyjeździe i 5 okrążeń później; degradacja mieszanek w stawce.
- **Sektory**: twoje najlepsze sektory na tle najlepszych w wyścigu, miejsce w każdym sektorze i idealne okrążenie (suma najlepszych sektorów).
- **Zakręty**: najlepszy przejazd, średni czas i średnia strata w każdym zakręcie, powtarzalność, prędkość minimalna, punkt hamowania i wykresy prędkości w trzech zakrętach z największą stratą.
- **Stawka**: ranking tempa wszystkich kierowców.
- **Drukuj / PDF**: jasna wersja do wydruku. Na iPadzie: Drukuj → gest rozsunięcia na podglądzie → Udostępnij, aby zapisać PDF.

Ograniczenia: wykres pozycji i „cudze powietrze” zbierane są od momentu uruchomienia serwera. Reszta odtwarza się z historii okrążeń gry, także po restarcie. Raport z treningu lub kwalifikacji pomija części wyścigowe.

Jak to jest liczone, żeby można było to ocenić:
- **Dane**: pakiet Session History zawiera pełną historię okrążeń i stintów **każdego** auta, więc analiza odtwarza się sama po odświeżeniu strony lub restarcie serwera. Wyjątek: wykres pozycji i „cudze powietrze” zbierane są od chwili uruchomienia serwera.
- **Korekta na paliwo**: 0,03 s na kg (źródła popularne podają 0,03 s/kg oraz 0,03–0,05 s na okrążenie), spalanie mierzone z twojego paliwa, bo F1 25 nie ma tankowania. Czasy są sprowadzane do masy paliwa z okrążenia 1.
- **Czyste okrążenia**: bez okrążenia 1, wjazdu i wyjazdu z alei, okrążeń pod SC/VSC, nieważnych i wolniejszych niż 107% mediany auta.
- **Okrążenie zjazdu**: gra podaje „koniec stintu”, ale w zapisach z prawdziwej gry wolne były dwa okrążenia po nim, a nie to okrążenie i następne (jak w opisie formatu). Analiza rozpoznaje wariant sama dla całej stawki: ze statusu alei widzianego na żywo, a po restarcie serwera z czasów okrążeń.
- **Strata w alei**: (okrążenie wjazdu + wyjazdu) − 2 × tempo odniesienia, mediana ze wszystkich postojów w sesji pod zielonym światłem. Do czasu dwóch obserwacji używana jest wartość domyślna (22 s).
- **Pozycja po zjeździe**: Twój odstęp do lidera + strata, porównany z odstępami pozostałych aut. Nie uwzględnia postojów rywali w tym samym czasie.
- Stałe w grze mogą wyglądać inaczej niż w prawdziwej F1, więc można je zmienić zmiennymi środowiskowymi z tabeli niżej.

**Koszt**: analiza liczy się co ok. 1 s i **tylko wtedy, gdy ktoś ma otwartą stronę** (ok. 2 ms na przebieg, test mierzy to automatycznie). Tablica pit stopów jest pomijana poza wyścigiem. Podsumowanie liczy się dopiero po otwarciu. Analiza zakrętów liczy się raz po każdym nowym okrążeniu (pamiętane jest do 40 okrążeń, ok. 24 KB każde). Komunikaty liczy przeglądarka co 0,5 s z danych, które i tak dostaje.

## Nagrywanie i odtwarzanie sesji

Serwer potrafi zapisać surowe pakiety z gry i odtworzyć je później, tak jakby gra jechała na żywo. Dzięki temu każdą poprawkę analizy da się sprawdzić na prawdziwej sesji bez uruchamiania gry.

```bash
node server.js --record                          # nagrywa do data/recordings/*.f1rec.gz (to samo: RECORD=1)
node server.js --replay data/recordings/PLIK     # odtwarza nagranie; REPLAY_SPEED=8 przyspiesza
node tools/record.js data/recordings/PLIK        # szybki przebieg przez parser i analizę, wynik w konsoli
```

Na Windows przed uruchomieniem `Telemetry.bat` ustaw zmienną: w oknie poleceń `set RECORD=1`, potem `windows\Telemetry.bat`. Nagranie zamyka się poprawnie po Ctrl+C. Godzina jazdy przy 30 Hz to kilkadziesiąt do ok. 100 MB. Odtwarzanie zapisuje raporty i tory w `data/replay/`, żeby nie mieszać ich z prawdziwymi, i nie zajmuje portu UDP gry.

## HTTPS i Tailscale

Bez HTTPS wszystko działa, ale przeglądarka wyłącza service worker (działanie offline) i blokadę uśpienia ekranu. Opcje:

- **Tailscale** (najprostsze). Zainstaluj na VPS, iPadzie i komputerze, ustaw `ALLOW_IPS=100.64.0.0/10` i w grze podaj adres VPS z Tailscale. Wtedy w ogóle nie wystawiasz portów do internetu, a `tailscale cert` wystawia certyfikat HTTPS.
- **Własna domena + certyfikat.** Wskaż `TLS_CERT` i `TLS_KEY`. Let's Encrypt musi dotrzeć do serwera podczas wystawiania certyfikatu, więc przy zaporze ograniczonej do twojego IP użyj weryfikacji DNS-01 (np. `certbot --manual --preferred-challenges dns`).

## Zmienne środowiskowe

| Zmienna | Domyślnie | Opis |
|---|---|---|
| `ALLOW_IPS` | sieci prywatne | kto może otwierać WWW (IP lub CIDR) |
| `GAME_IPS` | jak `ALLOW_IPS` | skąd przyjmować UDP z gry |
| `HTTP_PORT` | 8080 | port WWW |
| `UDP_PORT` | 20777 | port UDP |
| `HOST` | 0.0.0.0 | adres nasłuchu (tylko IPv4, więc iPad łączy się po IPv4) |
| `TRUST_PROXY` | wyłączone | `1` = IP klienta z `X-Forwarded-For` (tylko za reverse proxy) |
| `TLS_CERT`, `TLS_KEY` | brak | włączają HTTPS w samym serwerze |
| `FUEL_S_PER_KG` | 0.03 | wpływ paliwa na czas okrążenia (s na kg) |
| `FUEL_BURN_KG` | 1.7 | spalanie (kg/okr.) używane, zanim uda się je zmierzyć |
| `PIT_LOSS_S` | 22 | strata w alei (s) do czasu pierwszych obserwacji |
| `SLOPE_WARN`, `SLOPE_CLIFF` | 0.08 / 0.15 | progi degradacji (s/okr.) dla werdyktów „wyraźna degradacja” i „opony siadają” |
| `WEAR_LIMIT` | 70 | próg zużycia opon (%) do prognozy wymiany |
| `SAVE_PARTIAL` | wyłączone | `1` = zapisuj raporty także z sesji przerwanych (restart, wyjście do menu) |
| `RECORD` | wyłączone | `1` = nagrywaj pakiety z gry (jak `--record`) |
| `REPLAY_SPEED` | 1 | przyspieszenie odtwarzania nagrania (`--replay`) |
| `DATA_DIR` | `./data` | katalog danych: układ, logo, raporty (`sessions/`), geometria torów (`tracks/`). Tryb `--demo` zapisuje raporty i tory w `DATA_DIR/demo/`, żeby nie mieszać ich z prawdziwymi |
| `DEMO_TYPE`, `DEMO_LAPS`, `DEMO_SPEED`, `DEMO_SC`, `DEMO_RAIN` | 15 / 15 / 4 / 8-9 (tylko wyścig) / brak | tylko tryb `--demo`: rodzaj sesji (15 wyścig, 1 trening, 5 kwalifikacje), liczba okrążeń, przyspieszenie czasu, okrążenia SC lub `off`, deszcz za N minut. Na treningu i w kwalifikacjach symulator popełnia różne błędy w zakrętach, żeby było co analizować |

## Rozwiązywanie problemów

| Objaw | Co sprawdzić |
|---|---|
| Żółty pasek „Czekam na dane z gry” | IP i port w grze, reguła `ufw` dla UDP, `GAME_IPS`. W Ustawieniach → Połączenie licznik „Odrzucone (zły IP)” rosnący = `GAME_IPS` nie zawiera adresu, z którego wysyła gra. |
| Ostrzeżenie o formacie pakietów | W grze ustaw UDP Format: 2025. |
| Połączenie przestało działać po kilku dniach | Dostawca internetu zmienił ci publiczne IP. Zaktualizuj `ALLOW_IPS`, `GAME_IPS` i reguły `ufw`. Przy CGNAT (wspólne IP z innymi klientami) allowlista jest słaba, użyj Tailscale. |
| Strona nie otwiera się z iPada | Adres po IPv4 (`http://1.2.3.4:8080`), nie po nazwie z rekordem AAAA. |
| Mapa jak lustrzane odbicie | Ustawienia → „Odbij mapę toru w pionie”. |
| Okno serwera pokazuje „Port UDP 20777 jest zajęty” | Na tym porcie nasłuchuje już inny program (np. SimHub) albo druga kopia telemetrii. Zamknij go lub ustaw inny port (`UDP_PORT`) i ten sam port w grze. Serwer celowo nie współdzieli portu, bo na Windows pakiety rozdzielałyby się wtedy po cichu między programy. |
| „Port WWW 8080 jest zajęty” | Inny program używa portu 8080. Uruchom z `HTTP_PORT=8081` i otwieraj `:8081` na iPadzie. |
| Zapas paliwa wygląda podejrzanie | Gra podaje „paliwo w okrążeniach” jako wartość z MFD; aplikacja sama rozpoznaje, czy to zapas, czy pełna liczba okrążeń, porównując ją z ilością paliwa i zmierzonym spalaniem. Przez pierwsze 2–3 okrążenia (zanim spalanie zostanie zmierzone) używane jest spalanie domyślne. |

Opóźnienie to czas łącza gra → VPS → iPad. Dla ekranu telemetrii zwykle jest niezauważalne, ale zależy od odległości do VPS, więc wybierz serwer blisko siebie.
