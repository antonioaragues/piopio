// The real test's Android app (test/simulator-real.test.ts). Its layout is the test's map, as the iPhone one's: the top
// half is one big button, the bottom half starts with a text field. Each tap, each name sent and each link print a line
// (System.out, in the log) the test reads.
package dev.piopio.sample.birds;

import android.app.Activity;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.text.InputType;
import android.view.Gravity;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

public class MainActivity extends Activity {
    private int count = 0;

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);

        TextView birds = new TextView(this);
        birds.setText("0 birds");
        birds.setTextSize(22);
        birds.setGravity(Gravity.CENTER);

        Button add = new Button(this);
        add.setText("Add a bird");
        add.setTextSize(28);
        add.setTextColor(Color.WHITE);
        add.setBackgroundColor(Color.rgb(10, 132, 255));
        add.setOnClickListener(v -> {
            count++;
            birds.setText(count + " birds");
            System.out.println("birds: " + count);
        });
        root.addView(add, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));

        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.VERTICAL);
        EditText name = new EditText(this);
        name.setHint("Name");
        name.setTextSize(26);
        name.setGravity(Gravity.CENTER);
        name.setSingleLine(true);
        name.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        name.setImeOptions(EditorInfo.IME_ACTION_DONE);
        name.setBackgroundColor(Color.rgb(255, 243, 196));
        name.setOnEditorActionListener((v, action, event) -> {
            System.out.println("name: " + name.getText());
            return false;
        });
        bottom.addView(name, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 300));
        bottom.addView(birds, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        root.addView(bottom, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1));

        setContentView(root);
        System.out.println("Birds started");
        Uri link = getIntent().getData();
        if (link != null) System.out.println("link: " + link);
    }

    @Override
    protected void onNewIntent(android.content.Intent intent) {
        super.onNewIntent(intent);
        if (intent.getData() != null) System.out.println("link: " + intent.getData());
    }
}
