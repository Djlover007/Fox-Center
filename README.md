# Fox Center

Mediacenter im Kodi-Stil für Android, Android TV, Fire TV und Windows. Design by Mr.Fox.

- **Videos:** Filme und Serien vom Gerät (Serien werden am Namen erkannt, z. B. `Serie S01E02.mkv`), Weiterschauen, Gesehen-Haken, Favoriten
- **Netzwerk:** Mediaserver im WLAN (DLNA: FRITZ!Box, NAS, Plex, Jellyfin, Emby), WebDAV (z. B. Nextcloud) und HTTP-Ordner
- **Mediatheken:** ARD, ZDF, arte, 3sat, KiKA und die Dritten mit Suche, Rubriken und Live (Suche über MediathekViewWeb)
- **Downloads:** Videos aus den Mediatheken und eigenen Netzwerk-Quellen offline speichern, wahlweise nur im WLAN
- **Tempo:** Zeitlupe ab 0,1× bis 2× in beiden Playern
- **Musik:** Titel, Alben, Künstler, Ordner, Zufall, Wiederholen
- **Live-TV:** eigene M3U-Senderlisten mit Gruppen, Suche und Lieblingssendern
- **Bilder:** Alben, Vollbild, Diashow
- **TMDb (freiwillig):** Poster, Bewertung und Inhalt mit eigenem kostenlosen Schlüssel
- Bedienung mit Fernbedienung (Pfeile, OK, Zurück), Player mit Media3 (HLS, DASH, MKV, Untertitel)

Die APK baut GitHub Actions bei jedem Push, sie liegt dann unter *Releases*. Updates gibt es in der App über Einstellungen › App-Update.

Fox Center bringt keine Filme oder Sender mit – es spielt ab, was dir gehört oder frei verfügbar ist.

## Windows

Die Windows-App liegt im Ordner `windows/` (Electron, gleiche Oberfläche). Formate, die Windows nicht direkt abspielt (AVI, MPG, WMV, HEVC, AC3/DTS), wandelt sie beim Abspielen mit ffmpeg um. Der Installer `FoxCenter-Setup.exe` liegt unter *Releases*.
