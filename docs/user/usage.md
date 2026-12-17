# Using TegridyData

[← README](../../README.md)

The interface is in German. This page gives the German labels where you need them.

## Adding sources
Click **Hinzufügen** (Add) to upload PDF, DOCX, Markdown or TXT files, up to 20 MB and 100,000 characters of text each (roughly 40 pages), and up to 300 pages for PDFs. You can ask questions about a source as soon as it is searchable.

TegridyData rejects scans that contain no text. It has no text recognition (OCR).

## Asking questions
TegridyData only searches the sources you have ticked. Once a language model is connected, it understands follow-up questions such as "And for new customers?" in the context of the chat.

If you mention a section number, as in "What does § 7 say?", the model also receives that section, up to 12 passages. Very long sections are cut off at that point.

## Checking citations
Each number next to an answer is a citation. Click it to open the original with the passage highlighted. Use the arrows to move between citations.

A valid citation means that the text appears in the document exactly as quoted. Whether the answer interprets it correctly is for you to judge.

## New versions
If a new document resembles an existing one, TegridyData suggests adding it as a new version. The decision is yours. The old version is kept, and you can tick it again at any time.

The suggestion can be wrong for different contracts based on the same template. In that case, decline it.

## Notebooks and chats
A notebook groups sources on one topic and can hold several chats. They share the same sources, but each chat only knows its own history.

Stay on the page while an answer is being written: reloading or closing the tab cancels it.

## Conflicts and changes
Once a language model is connected for the knowledge layer, TegridyData compares the statements in your sources. Conflicts appear as **Offen** (open), **Zu klären** (to be clarified), resolved by a passage, or decided by you. You can give one statement precedence or discard the conflict, and revoke that decision later. For a new version, the diff shows what changed in substance. Unticking a source takes its statements out of the comparison right away.

Some reported conflicts are false. Check them against the original. [How it works](how-it-works.md#conflicts-and-changes) explains the steps.
