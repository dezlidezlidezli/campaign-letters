# Demo material for testing the builder

Five **made-up** campaigns. Every place, organisation, person and number here is invented, and every
email address uses the reserved `.example` domain, so nothing can reach a real inbox.

| Folder | Who's writing | To whom | Files |
|---|---|---|---|
| `1-bus-route` | Residents | A regional council | Web page, meeting notes, survey summary, recipients CSV |
| `2-nurse-staffing` | Nurses | A hospital board | PDF memo, Word bulletin, roster figures, recipients CSV |
| `3-student-rents` | Students in housing | An accommodation provider | PDF rent notice, meeting minutes, group-chat export, recipients CSV |
| `4-youth-centre` | Young people and parents | A shire council | Web page budget extract, petition comments, recipients CSV |
| `5-messy-inbox` | Library staff | A university | A long forwarded email chain with signatures and replies, a long policy document, recipients pasted loosely |

## How to use

1. Open the builder, give the campaign a name, and on **Your material** drop in every file from one folder
   (or paste the text files).
2. On **Recipients**, use **Paste a list** and paste the CSV (or upload it). The committee or board members
   have a `List` column; make a second list with that exact name first so they land in it.
3. For the AI steps, copy the prompts into Claude or ChatGPT as normal.

## Things worth watching for

- `3-student-rents`: the minutes include a claim the committee itself hasn't checked (international students and visas). A good set-up leaves it out of the facts, or you should untick it.
- `5-messy-inbox`: the key points are buried in quoted replies, signatures and boilerplate. The most important one ("cuts 11 weekend casual positions") isn't ticked by default, so you'll have to spot and tick it.
- `5-messy-inbox/recipients-as-written.txt`: recipients written loosely in an email. Paste it into **Paste a list** to see how it copes.

To regenerate the PDF and Word files from `_sources/`: `node demo-material/_sources/make.mjs` and `python3 _sources/make_docx.py` from inside `demo-material/`.
