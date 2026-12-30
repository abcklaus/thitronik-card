# Thitronik-Fahrzeugkarte für Home Assistant

Zeigt den Zustand einer Thitronik WiPro III am gezeichneten Fahrzeug: verriegelt, scharf, Zündung,
vier Türen, sieben Fenster und Dachluke. Die Daten liefert
[esphome-thitronik](https://github.com/abcklaus/esphome-thitronik). Die Karte zeigt nur an, sie schaltet nichts.

## Installation

1. `thitronik-card.js` nach `/config/www/` kopieren. War der Ordner `www` neu, Home Assistant neu starten.
2. Unter **Einstellungen → Dashboards → Ressourcen** hinzufügen: `/local/thitronik-card.js?v=1`, Typ **JavaScript-Modul**.
3. Dashboard bearbeiten, Karte **Thitronik Fahrzeugkarte** hinzufügen.

Nach jedem Austausch der Datei die Zahl hinter `?v=` erhöhen, sonst bleibt die alte Version im Cache.

## Konfiguration

Alles lässt sich im visuellen Editor einstellen. Alle Angaben sind optional.

```yaml
type: custom:thitronik-card
locked: binary_sensor.thitronik_verriegelt
armed: binary_sensor.thitronik_scharf
ignition: binary_sensor.thitronik_zundung
door_any: binary_sensor.thitronik_tur        # Sammelmeldung der Anlage
doors:                                       # eigene Türsensoren, soweit vorhanden
  driver: binary_sensor.beispiel_fahrertur
  passenger: binary_sensor.beispiel_beifahrertur
  sliding: binary_sensor.beispiel_schiebetur
  rear: binary_sensor.beispiel_hecktur
windows:                                     # Nummern sind Beispiele, siehe unten
  left_front: binary_sensor.thitronik_fenster_1
  left_middle: binary_sensor.thitronik_fenster_2   # kleines Fenster
  left_rear: binary_sensor.thitronik_fenster_3
  right_front: binary_sensor.thitronik_fenster_4   # in der Schiebetür
  right_rear: binary_sensor.thitronik_fenster_5
  rear_left: binary_sensor.thitronik_fenster_6     # von hinten gesehen
  rear_right: binary_sensor.thitronik_fenster_7
  roof: binary_sensor.beispiel_dachluke
```

- **Fenster zuordnen:** jedes Fenster einmal öffnen und nachsehen, welcher Sensor reagiert.
- Die **Binärsensoren** verwenden, nicht die gleichnamigen Schalter. Nur sie zeigen bestätigte Zustände.

## Darstellung

| Aussehen | Bedeutung |
|---|---|
| normal gezeichnet | geschlossen |
| geöffnet gezeichnet, rot | offen |
| gelb gestrichelt | Tür möglicherweise offen |
| blass, grau gepunktet, „?“ | unbekannt: kein Sensor oder keine Daten |

Antippen öffnet die Details der Entität.

### Türen

Die Anlage meldet nur, dass *irgendeine* Tür offen ist. Daraus folgt:

1. Ein eigener Sensor hat immer Vorrang.
2. Meldet die Anlage „zu“, gelten Türen ohne eigenen Sensor als geschlossen.
3. Meldet sie „offen“ und kein eigener Sensor erklärt das, werden die übrigen Türen gelb.
   Melden alle vier eigenen Sensoren „zu“, werden alle vier gelb.
4. Erklärt ein eigener Sensor die Meldung, sind die Türen ohne Sensor unbekannt.
5. Ohne Sammelmeldung sind Türen ohne eigenen Sensor unbekannt.

Laut Protokoll ist die Sammelmeldung an Seiten- und Beifahrertür nachgewiesen. Fahrer- und Hecktür
bitte am Fahrzeug prüfen: Meldet die Anlage sie nicht, würde Regel 2 sie fälschlich als geschlossen zeigen.

## Vorschau und Tests

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

- Vorschau ohne Anlage: <http://127.0.0.1:8765/demo/>
- Tests: <http://127.0.0.1:8765/tests/>

## Lizenz

[MIT](LICENSE)
