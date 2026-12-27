package io.github.axansh.queuerate;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteCursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteProgram;
import android.database.sqlite.SQLiteStatement;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Runs the SQL of the pages. The tables are defined in frontend/src/android/schema.js. */
final class Database extends SQLiteOpenHelper {
    private static Database instance;

    static synchronized Database get(Context context) {
        if (instance == null) instance = new Database(context.getApplicationContext());
        return instance;
    }

    private Database(Context context) {
        super(context, "queuerate.db", null, 1);
    }

    @Override
    public void onConfigure(SQLiteDatabase db) {
        db.setForeignKeyConstraintsEnabled(true);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
    }

    JSONObject query(String sql, JSONArray args) throws JSONException {
        // Unlike rawQuery(), this keeps the types of the arguments
        SQLiteDatabase.CursorFactory factory = (db, driver, editTable, query) -> {
            bind(query, args);
            return new SQLiteCursor(driver, editTable, query);
        };
        try (Cursor cursor = getWritableDatabase().rawQueryWithFactory(factory, sql, null, null)) {
            JSONArray rows = new JSONArray();
            int count = cursor.getColumnCount();
            while (cursor.moveToNext()) {
                JSONArray row = new JSONArray();
                for (int i = 0; i < count; i++) {
                    switch (cursor.getType(i)) {
                        case Cursor.FIELD_TYPE_NULL -> row.put(JSONObject.NULL);
                        case Cursor.FIELD_TYPE_INTEGER -> row.put(cursor.getLong(i));
                        case Cursor.FIELD_TYPE_FLOAT -> row.put(cursor.getDouble(i));
                        default -> row.put(cursor.getString(i));
                    }
                }
                rows.put(row);
            }
            return new JSONObject().put("columns", new JSONArray(cursor.getColumnNames())).put("rows", rows);
        }
    }

    /** Run [[sql, args], ...] in one transaction. Returns how many rows each statement changed. */
    JSONObject batch(JSONArray statements) throws JSONException {
        JSONArray changes = new JSONArray();
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            for (int i = 0; i < statements.length(); i++) {
                JSONArray entry = statements.getJSONArray(i);
                try (SQLiteStatement statement = db.compileStatement(entry.getString(0))) {
                    bind(statement, entry.getJSONArray(1));
                    changes.put(statement.executeUpdateDelete());
                }
            }
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
        return new JSONObject().put("changes", changes);
    }

    private static void bind(SQLiteProgram program, JSONArray args) {
        for (int i = 0; i < args.length(); i++) {
            Object value = args.opt(i);
            if (value == null || value == JSONObject.NULL) program.bindNull(i + 1);
            else if (value instanceof Integer || value instanceof Long) program.bindLong(i + 1, ((Number) value).longValue());
            else if (value instanceof Number) program.bindDouble(i + 1, ((Number) value).doubleValue());
            else program.bindString(i + 1, value.toString());
        }
    }
}
