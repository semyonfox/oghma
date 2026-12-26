# Your first week with OghmaNotes

> **Status:** Current student guide
> **Last reviewed:** 2026-12-26
> **Source of truth for:** First-week student setup and daily study routines

This guide walks through your first week in OghmaNotes. You do not need to set up everything on day one. Connect Canvas and bring in one module first, then add planning, Focus, quizzes, and shortcuts as the week goes on.

## Day one: connect Canvas

When you sign in for the first time, the welcome window offers **Connect Canvas**, **Read Getting Started**, or **Skip**. You can also open **Settings** at the bottom of the left sidebar and go to **Canvas** at `/settings#canvas` at any time.

1. Under **Find your school on Canvas**, type at least three characters of your school name and choose it from the list. If your school is not listed, click **Use your Canvas URL instead** and enter the Canvas address you sign in to, such as `example.instructure.com`.
2. Open Canvas in another tab and go to **Account > Settings**.
3. Scroll to **Approved Integrations** and click **Add New Access Token**.
4. Name the token `OghmaNotes`, set an expiry date and time, and click **Generate Token**. Canvas limits student tokens to 30 days.
5. Under **Access Token Details**, copy the full code. It can contain letters, numbers, and symbols.
6. Back in OghmaNotes, paste the code into **API Token** and click **Connect Canvas**.

Once connected, your courses appear under **Courses**. Tick the courses you want, or click **Select all**. Start with one or two current courses if you want to test things first.

When course content import is turned on, click **Import selected courses**, check the file count in **Canvas import estimate**, and click **Import now**. The import runs in the background, so you can leave the page while it works. A PDF can show up in your folders before its extracted text is ready in search and chat. If you need to stop early, click **Stop import**. Anything already imported stays in your library. Later in the week, return to **Settings > Canvas** and click **Check for updates** to pull in new files, or **Retry failed files** if anything failed.

If your server has Canvas file import paused, your assignment deadlines still sync to **Calendar** and **Coursework**. You can still click **Download full Canvas archive** to save a ZIP of your course files, and upload your own files into **Notes**.

## Day one: bring in your notes

Open **Notes** at `/notes` from the left sidebar.

- **Create or upload from the file list.** Click the **New** button above your files and choose **New note**, **New folder**, or **Upload files**.
- **Attach a PDF while writing.** Drop or paste a PDF straight into an open note. OghmaNotes uploads the file into the same folder and adds a link to it in your note.
- **Import an existing folder or Obsidian vault.** Put your notes and files into a `.zip` archive of up to 10GB. Open **Settings > Data & Export** at `/settings#data` and click **Select .zip file** under **Import Notes**. OghmaNotes checks the archive and lists what is new and what is already in your account. Nothing is added until you click **Import**. If you want to undo it afterwards, click **Undo this import**. That moves the newly added files to Trash and keeps any files you edited.

While writing, press `Ctrl+S` on Windows or Linux, or `Cmd+S` on Mac, to save. You can also click **Unsaved** in the note header. Type `/` to insert blocks such as headings or tables, and type `[[` to link to another note. Open the **Syntax Guide** at `/syntax-guide` when you want Markdown examples.

Your files start in folders. Click **View** at the top of the file list to change how they are shown:

- Switch **Group by** from **Folders** to **Tags** to group notes by topic once a study map has sorted a course, with your own `#tags` at the top.
- Turn on **Hide finished courses** to keep older modules out of the way.
- Toggle **Images and files**, change **Sort** between **Name** and **Recently edited**, or click **Refresh notes**.

Anything you delete goes to **Trash** at `/notes/trash`, where you can restore it.

## Day two: set up your calendar and study plan

Open **Calendar** at `/calendar` to see your Canvas deadlines, personal tasks, exams, and study blocks together. Switch between **Day**, **Week**, and **Month** at the top right, or click **Today** to jump back.

Click **Add** in the top right to add:

- **Task** for your own deadlines outside Canvas.
- **Study block** for a single session on a chosen date and time.
- **Exam** with an **Exam name**, **Exam date and time**, optional **Canvas course**, and **Hours to revise**.

To build a weekly study plan automatically, click **Plan study time** in the calendar bar:

1. Tick **Schedule study blocks automatically**.
2. Set your daily **Start** and **End** study hours and pick your **Study days**.
3. Choose a **Block length** of `30m`, `60m`, `90m`, or `120m`, and set your **Daily limit (minutes)**.
4. Optionally paste a read-only calendar feed into **Private calendar link**, such as Google Calendar's secret iCal address, so study blocks work around lectures and other events.
5. Click **Save changes**.

If a task or exam still needs an estimate, it appears under **Needs a time estimate** in the same window. Anything that cannot fit before its deadline appears under **Work that won't fit**, where you can adjust **Estimated hours** and click **Save**. Whenever your week changes, open **Plan study time** and click **Replan**.

In **Day** or **Week** view, drag any study block to move it to another slot. At the bottom of the calendar, click **Use these dates in your own calendar app** to subscribe from Apple Calendar, Google Calendar, or Outlook.

To check grades, lecturer comments, or submit supported Canvas work, open **Coursework** at `/coursework`.

## Day three: run a Focus session

Focus pairs a timer with a task and logs your study time against your calendar blocks.

1. Click **Focus** in the left sidebar. You can also start Focus from any task's menu by clicking **Start Focus**, or through `Ctrl+K`.
2. In **What are you working on?**, pick an upcoming task, or choose **No task, just the timer**.
3. Choose a **Session length** of **15 min**, **25 min**, or **50 min**, then click **Start 15 min**, **Start 25 min**, or **Start 50 min**.

Breaks scale with the round length you pick. A 25-minute round gives a 5-minute short break, with a longer break after every fourth round.

While the timer runs, it stays visible in the sidebar, or as a floating bar on small screens. Click it to open the full-screen focus view. Use **Pause**, **Resume**, **Skip**, or **End session** at any time. Whole minutes you work are logged to the task you picked, even if you end a round early, and they tick off its study block once covered.

## Day four: practise with quizzes

Open **Quiz** at `/quiz` to turn your notes into practice questions and spaced-repetition flashcards. The top bar shows how many cards are due and how many you have in total.

- Click **Start Review** to review due cards across all your notes, or pick one course from **Courses**.
- If a course has no cards yet, click it where it says **Generate questions** to create your first set in the background.
- For multiple-choice questions, clicking an option checks your answer straight away. You can also press `1` to `4` or `A` to `D` on the keyboard.
- For typed answers, type your answer and click **Check Answer** or press `Enter`.
- For flashcards, click **Reveal answer**, then rate yourself with **Again**, **Hard**, **Good**, or **Easy**.
- If you get stuck before answering, click **Hint**. After answering, look under **From your notes** for related source notes, or click **Explain simply** or **Give an example**.

If you have an exam coming up, look under **Exam workload** at the top of **Quiz** and click **Add exam**. OghmaNotes pulls cards due after the exam forward into the days before it, up to 20 extra cards a day across all exams, without changing your normal review schedule. Click **Prioritise exam** to practise that exam's cards first.

Click **Manage** above **Courses** to archive or restore old modules, and use the export icon on a course row to export its cards for Anki.

## Day five: work side by side with the side panel

In **Notes** on a desktop screen, click **Toggle side panel** at the top right of the note header to open a tabbed panel beside your main note.

Click the `+` button, labelled **Open in the side panel**, to add a tab:

- **Slides, PDF or note** searches your library and opens any file beside the note you are writing.
- **Original PDF**, or **Original file**, opens the source file for an extracted note. You can also click **Original PDF** right next to the note title.
- **New AI chat** starts a chat focused on the note you have open. **Past chats** reopens an earlier conversation in its own tab. Closing a chat tab does not delete the chat or stop an answer that is still running.
- **Details** shows tags, course, and dates for the open note. **Tasks** shows your task list beside your notes.

You can also drag a file from the file tree into the side panel, drop it on the right half of the main note when the panel is closed, or right-click a file and pick **Open in split view**.

A few controls make the side panel quicker once you have several tabs open:

- Click **Swap with the main note** in a side file's header, or drag its header across, to trade places with the main note.
- Click **Fill the window** at the top right of the side panel to expand the current tab across the workspace. Press `Escape` or click it again to go back.
- Drag tabs to reorder them, or right-click a tab for **Move earlier**, **Move later**, or **Close other tabs**. With a tab focused on the keyboard, press `Ctrl+Shift+Left` or `Ctrl+Shift+Right` to move it, and press `Delete` to close it.

On phones and narrow screens, files open as full pages and the side panel opens as a drawer for **Details**, **Tasks**, and chats.

## Day six and seven: get around fast with Ctrl K

Press `Ctrl+K` on Windows or Linux, or `Cmd+K` on Mac, from anywhere in the app. You can also click **Search** at the top of the left sidebar.

Start typing to search across **Destinations**, **Notes**, **AI Chats**, and **Quizzes**. Exact keyword matches appear first. Once you type three or more characters and pause, OghmaNotes also searches your notes by meaning.

You can use `Ctrl+K` to jump straight to actions as well as notes:

- Type a page or tool name such as `plan study time`, `new note`, `upload files`, `focus`, `grades`, `trash`, or `syntax guide`.
- Type any Settings section or row such as `canvas`, `import notes`, `theme`, or `export notes`.
- While a note is open, type to open side panel tools directly: **Ask AI beside this note**, **Note details**, or **Tasks beside this note**.
- Click **Ask AI Chat about "..."** at the top of the list to turn your search straight into a cited chat question.

Use the Up and Down arrow keys to pick a result, press `Enter` to open it, and press `Esc` to close.
