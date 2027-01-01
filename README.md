# Thitronik-Karten für Home Assistant

Zwei Karten für eine Thitronik WiPro III. Die Daten liefert
[esphome-thitronik](https://github.com/abcklaus/esphome-thitronik).

- **Fahrzeugkarte:** zeigt den Zustand am gezeichneten Fahrzeug: verriegelt, scharf, Zündung, Alarm,
  vier Türen, sieben Fenster und zwei Dachluken. Sie zeigt nur an, sie schaltet nichts.
- **[Bedienkarte](#bedienkarte):** verriegelt und schärft per Schieber.

![Karte mit offener Schiebetür](https://raw.githubusercontent.com/abcklaus/thitronik-card/main/docs/schiebetuer.png)

## Installation

[![Repository in Home Assistant öffnen](https://my.home-assistant.io/badges/hacs_repository.svg)](https://my.home-assistant.io/redirect/hacs_repository/?owner=abcklaus&repository=thitronik-card&category=plugin)

Der Knopf öffnet das Repository direkt in Home Assistant. Von Hand geht es so:

**Home Assistant 2026.11 oder neuer (Marketplace)**

1. **Einstellungen → Marketplace** öffnen und oben rechts **Aus Link hinzufügen** (*Add from link*) wählen.
   Dafür muss dort ein GitHub-Konto verbunden sein, Home Assistant fragt bei Bedarf danach.
2. `https://github.com/abcklaus/thitronik-card` eintragen und hinzufügen.
3. Die Karte in der Liste öffnen, installieren und den Browser neu laden.

**Home Assistant 2026.10 oder älter (HACS)**

1. In HACS oben rechts über die drei Punkte **Benutzerdefinierte Repositories** öffnen.
2. `https://github.com/abcklaus/thitronik-card` mit dem Typ **Dashboard** hinzufügen.
3. Die Karte herunterladen und den Browser neu laden.

Danach das Dashboard bearbeiten und die Karte **Thitronik Fahrzeugkarte** oder
**Thitronik Bedienkarte** hinzufügen. Die Ressource wird automatisch eingetragen, außer bei Ressourcen in YAML.

<details>
<summary>Ohne HACS oder Marketplace</summary>

1. `thitronik-card.js` nach `/config/www/` kopieren. War der Ordner `www` neu, Home Assistant neu starten.
2. Unter **Einstellungen → Dashboards → Ressourcen** hinzufügen: `/local/thitronik-card.js?v=1`, Typ **JavaScript-Modul**.

Nach jedem Austausch der Datei die Zahl hinter `?v=` erhöhen, sonst bleibt die alte Version im Cache.
Vor einem Wechsel zu HACS oder Marketplace diese Ressource und die Datei entfernen.

</details>

## Fahrzeugkarte

Alles lässt sich im visuellen Editor einstellen, jedes Fenster dort zusammen mit seiner Batterie.
Alle Angaben sind optional.

```yaml
type: custom:thitronik-card
locked: binary_sensor.thitronik_verriegelt
armed: binary_sensor.thitronik_scharf
ignition: binary_sensor.thitronik_zundung
alarm: binary_sensor.thitronik_alarm
gas_alarm: binary_sensor.thitronik_gasalarm  # färbt dieselbe Sirene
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
  roof_front: binary_sensor.beispiel_dachluke_vorn
  roof_rear: binary_sensor.beispiel_dachluke_hinten
batteries:                                   # Batteriesensoren, Schlüssel wie bei windows
  left_front: binary_sensor.thitronik_fenster_1_batterie
  left_middle: binary_sensor.thitronik_fenster_2_batterie
```

- **Fenster zuordnen:** jedes Fenster einmal öffnen und nachsehen, welcher Sensor reagiert.
- Die **Binärsensoren** verwenden, nicht die gleichnamigen Schalter. Nur sie zeigen bestätigte Zustände.

### Darstellung

| Aussehen | Bedeutung |
|---|---|
| normal gezeichnet | geschlossen |
| geöffnet gezeichnet, rot | offen |
| rote Batterie unter einem Fenster | Batteriesensor meldet „Niedrig“ |
| gelb gestrichelt | Tür möglicherweise offen |
| blass, grau gepunktet, „?“ | unbekannt: kein Sensor oder keine Daten |

| Symbol oben | Ein | Aus |
|---|---|---|
| Schloss | rot, geschlossen: versperrt | grün, offen: entsperrt |
| Schild | rot, gefüllt: scharf | grün, durchgestrichen: entschärft |
| Zündschloss | gelb, Schlüsselloch nach rechts gedreht | grau, Schlüsselloch senkrecht |
| Sirene | rot, mit Strahlen: Alarm oder Gasalarm | grau, ohne Strahlen: kein Alarm |

Antippen öffnet die Details der Entität.

Die Sirene wird rot, sobald Alarm **oder** Gasalarm gemeldet wird, ihr Text nennt den Grund. Grau ist sie nur, wenn
alle eingetragenen Alarmsensoren „aus“ melden. Fehlen Daten, erscheint „?“. Die Karte ersetzt keinen Gaswarner.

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

## Bedienkarte

![Bedienkarte mit zwei Schiebern](https://raw.githubusercontent.com/abcklaus/thitronik-card/main/docs/bedienkarte.png)

| Schieber | nach rechts | nach links |
|---|---|---|
| Schloss | verriegeln | entriegeln |
| Schild | schärfen | entschärfen |

Der Griff liegt auf der Seite des aktuellen Zustands: rechts und rot bei verriegelt oder scharf, links und grün bei
entriegelt oder entschärft. Ausgelöst wird erst, wenn er fast ganz zur anderen Seite gezogen und dort losgelassen
wird. Antippen bewirkt nichts.

```yaml
type: custom:thitronik-control-card
show_locked: true                            # Schieber Verriegeln/Entriegeln anzeigen
show_armed: true                             # Schieber Schärfen/Entschärfen anzeigen
locked: binary_sensor.thitronik_verriegelt   # bestätigter Zustand
locked_switch: switch.thitronik_verriegelt   # sendet das Kommando
armed: binary_sensor.thitronik_scharf
armed_switch: switch.thitronik_scharf
```

- Alles lässt sich im visuellen Editor einstellen. Ohne `show_…: true` bleibt ein Schieber ausgeblendet.
- **Verriegeln schärft mit, Entriegeln entschärft mit.** Das macht die Anlage, der zweite Schieber wandert dann von
  selbst. Schärfen und Entschärfen lassen die Verriegelung unverändert.
- Nach dem Auslösen pulsiert der Griff, bis der Binärsensor den neuen Zustand meldet. Geschieht das nicht
  innerhalb von 10 s, gleitet er zurück und „Nicht bestätigt“ erscheint.
- Ist der Zustand unbekannt, steht der Griff grau in der Mitte und ist gesperrt.
- Tastatur: Pfeiltaste legt den Griff vor, Enter löst aus, Escape bricht ab.
- Wer das Dashboard bedienen darf, kann das Fahrzeug öffnen. Die Karte fragt keinen Code ab.

## Vorschau und Tests

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

- Vorschau beider Karten ohne Anlage: <http://127.0.0.1:8765/demo/>
- Tests: <http://127.0.0.1:8765/tests/>

## Lizenz

[MIT](LICENSE)
