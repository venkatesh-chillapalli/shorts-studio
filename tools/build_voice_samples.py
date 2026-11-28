"""Builds voices.json and samples/<voice>.mp3 for the Studio's "Hear sample" button.

Browsers can't call the free Edge text-to-speech service directly, so samples are pre-recorded.
Run it with any Python that has edge-tts installed (pip install edge-tts):

    python tools/build_voice_samples.py            # only records voices that have no sample yet
    python tools/build_voice_samples.py --refresh  # re-record everything
"""
import asyncio
import json
import sys
from pathlib import Path

import edge_tts

SITE = Path(__file__).resolve().parent.parent
SAMPLES = SITE / "samples"
LOCALES = ["en-US", "en-IN", "en-GB", "en-AU", "te-IN", "hi-IN", "ta-IN", "kn-IN", "ml-IN", "mr-IN", "bn-IN",
           "gu-IN", "es-ES", "es-MX", "pt-BR", "fr-FR", "de-DE", "ar-SA", "id-ID"]
SENTENCES = {
    "en": "Hi! This is how your videos will sound.",
    "te": "నమస్కారం! మీ వీడియోలు ఇలా వినిపిస్తాయి.",
    "hi": "नमस्ते! आपके वीडियो ऐसे सुनाई देंगे।",
    "ta": "வணக்கம்! உங்கள் வீடியோக்கள் இப்படித்தான் ஒலிக்கும்.",
    "kn": "ನಮಸ್ಕಾರ! ನಿಮ್ಮ ವಿಡಿಯೋಗಳು ಹೀಗೆ ಕೇಳಿಸುತ್ತವೆ.",
    "ml": "നമസ്കാരം! നിങ്ങളുടെ വീഡിയോകൾ ഇങ്ങനെയാണ് കേൾക്കുക.",
    "mr": "नमस्कार! तुमचे व्हिडिओ असे ऐकू येतील.",
    "bn": "নমস্কার! আপনার ভিডিওগুলো এভাবে শোনাবে।",
    "gu": "નમસ્તે! તમારા વીડિયો આ રીતે સંભળાશે.",
    "es": "¡Hola! Así sonarán tus videos.",
    "pt": "Olá! É assim que seus vídeos vão soar.",
    "fr": "Bonjour ! Voici comment vos vidéos vont sonner.",
    "de": "Hallo! So werden deine Videos klingen.",
    "ar": "مرحبًا! هكذا ستبدو مقاطع الفيديو الخاصة بك.",
    "id": "Halo! Beginilah suara video Anda nanti.",
}


async def record(voice: dict, refresh: bool, sem: asyncio.Semaphore) -> bool:
    out = SAMPLES / f"{voice['ShortName']}.mp3"
    if out.exists() and out.stat().st_size > 0 and not refresh:
        return True
    text = SENTENCES[voice["Locale"].split("-")[0]]
    async with sem:
        for attempt in range(3):
            try:
                await edge_tts.Communicate(text, voice["ShortName"]).save(str(out))
                if out.stat().st_size > 0:
                    return True
            except Exception as e:  # the free service fails now and then
                print(f"  retry {voice['ShortName']}: {e.__class__.__name__}")
            await asyncio.sleep(2 * (attempt + 1))
    out.unlink(missing_ok=True)
    return False


async def main(refresh: bool) -> None:
    SAMPLES.mkdir(exist_ok=True)
    voices = [v for v in await edge_tts.list_voices() if v["Locale"] in LOCALES]
    sem = asyncio.Semaphore(4)
    ok = await asyncio.gather(*(record(v, refresh, sem) for v in voices))
    kept = [{"name": v["ShortName"], "gender": v["Gender"], "locale": v["Locale"]} for v, good in zip(voices, ok) if good]
    skipped = [v["ShortName"] for v, good in zip(voices, ok) if not good]
    kept.sort(key=lambda v: (LOCALES.index(v["locale"]), v["name"]))
    (SITE / "voices.json").write_text(json.dumps(kept, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{len(kept)} voices with samples; skipped (service gave no audio): {skipped or 'none'}")


if __name__ == "__main__":
    asyncio.run(main("--refresh" in sys.argv))
