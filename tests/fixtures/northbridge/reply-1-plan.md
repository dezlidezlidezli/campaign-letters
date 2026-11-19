Here's a proposed setup based on your material. I've kept every fact tied to your points.

```yaml
context:
  person: "student"
  people: "students"
  writer: "a student at Northbridge"
  decider: "the University"
  org: "Northbridge"
  spelling: "Australian/British"
about_fields:
  - kind: "describe"
    label: "How do you study?"
    options:
      - label: "Full-time undergraduate"
        phrase: "full-time undergraduate student"
      - label: "Part-time undergraduate"
        phrase: "part-time undergraduate student"
      - label: "Postgraduate"
        phrase: "postgraduate student"
  - kind: "unit"
    label: "Faculty"
    prefix: "in the"
    options: ["Faculty of Arts", "Faculty of Science", "Faculty of Business", "Faculty of Health"]
intro: "Northbridge University plans to stop opening the Central Library overnight from 2027, without asking students."
facts:
  - claim: "From Semester 1, 2027, the Central Library will no longer open 24 hours a day during semester."
    from: ["m1"]
  - claim: "The new hours are 8am to 10pm on weekdays and 10am to 6pm on weekends."
    from: ["m2"]
  - claim: "The University Services Committee approved the change on 4 November 2026 as part of a review of campus operating costs."
    from: ["m3"]
  - claim: "The review estimated savings of $420,000 a year, mostly from overnight security and cleaning."
    from: ["m4"]
  - claim: "In a Student Union survey of 1,214 students, 61% had used the library between 10pm and 8am at least once this semester."
    from: ["m11", "m12"]
  - claim: "The most common reasons were studying after a late shift (34%), having no quiet space at home (29%), group work with classmates who work during the day (18%), and late-night printing and computers (12%)."
    from: ["m13"]
  - claim: "Students living off campus were twice as likely to use the library overnight as students in residential colleges."
    from: ["m14"]
  - claim: "The Student Union was not consulted before the decision."
    from: ["m15"]
  - claim: "The Student Union asked for the cost review on 10 November 2026 and has not received it."
    from: ["m17"]
question: "When do you use the library after 10pm?"
answers:
  - label: "After a late shift at work"
    point: "Students who work evening shifts can only study after they finish, and the library is the place they can do it."
  - label: "When home is too noisy"
    point: "Many students have no quiet space at home or in shared housing, so the library at night is where they can focus."
  - label: "For group assignments"
    point: "Group work often has to happen late because classmates work or have classes during the day."
  - label: "To print or use a computer"
    point: "Some students rely on the library's computers and printers because they don't have their own, and deadlines don't keep office hours."
  - label: "Before exams and deadlines"
    point: "Closing at 10pm takes away study time exactly when assessment pressure is highest, apart from the short exam period."
boxes:
  - label: "I live off campus"
    point: "Off-campus students used the library overnight twice as often as college residents, and can't use college study rooms."
  - label: "I work while I study"
    point: "Working students can only study after their shifts, and closing at 10pm cuts them off."
  - label: "I have access requirements"
    point: "Students with access requirements may rely on the library's set-up, and being told to contact Disability Services isn't a replacement for a space they can use."
plans_box: ""
every_letter:
  - label: "Students weren't consulted"
    point: "The decision was made without consulting students or the Student Union, even though most students surveyed use the library overnight."
some_letters:
  - label: "Publish the cost review"
    point: "The University hasn't released the cost review behind the decision, even after the Student Union asked for it in writing."
asks:
  - "Keep the Central Library open 24 hours during semester in 2027 while students are consulted."
  - "Consult students and the Student Union before changing library hours."
  - "Publish the cost review behind the decision."
strip:
  cells: ["8am", "10am", "noon", "2pm", "4pm", "6pm", "8pm", {label: "CLOSED", span: 3, highlight: true}, "6am"]
  caption: ["Weekdays from 2027", "Closed 10pm to 8am"]
  description: "From 2027 the library would be open 8am to 10pm on weekdays and closed overnight."
keyword: "library"
```

Let me know if you’d like a different question!
