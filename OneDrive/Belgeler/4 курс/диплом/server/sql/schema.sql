IF OBJECT_ID('dbo.Dishes', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Dishes (
    id INT NOT NULL PRIMARY KEY,
    name NVARCHAR(200) NOT NULL,
    category NVARCHAR(40) NOT NULL,
    rating INT NOT NULL DEFAULT 3,
    emoji NVARCHAR(20) NULL,
    profileTags NVARCHAR(MAX) NULL,
    nutrition NVARCHAR(MAX) NULL,
    recipe NVARCHAR(MAX) NULL,
    ingredientIds NVARCHAR(MAX) NULL,
    isCustom BIT NOT NULL DEFAULT 0,
    isDeleted BIT NOT NULL DEFAULT 0
  );
END
GO

IF OBJECT_ID('dbo.Ingredients', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Ingredients (
    id INT NOT NULL PRIMARY KEY,
    name NVARCHAR(200) NOT NULL,
    unit NVARCHAR(30) NOT NULL,
    [group] NVARCHAR(50) NULL,
    nutritionPer100g NVARCHAR(MAX) NULL
  );
END
GO

IF COL_LENGTH('dbo.Ingredients', 'nutritionPer100g') IS NULL
BEGIN
  ALTER TABLE dbo.Ingredients ADD nutritionPer100g NVARCHAR(MAX) NULL;
END
GO

IF OBJECT_ID('dbo.NutritionProfiles', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.NutritionProfiles (
    id INT NOT NULL PRIMARY KEY,
    name NVARCHAR(120) NOT NULL,
    description NVARCHAR(500) NULL,
    suitableFor NVARCHAR(80) NOT NULL
  );
END
GO

IF NOT EXISTS (
  SELECT 1
  FROM sys.indexes
  WHERE name = 'IX_Dishes_Category_IsDeleted'
    AND object_id = OBJECT_ID('dbo.Dishes')
)
BEGIN
  CREATE INDEX IX_Dishes_Category_IsDeleted ON dbo.Dishes(category, isDeleted);
END
GO

IF OBJECT_ID('dbo.Users', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.Users (
    id INT IDENTITY(1, 1) NOT NULL PRIMARY KEY,
    login NVARCHAR(64) NOT NULL,
    email NVARCHAR(255) NOT NULL,
    passwordHash NVARCHAR(255) NOT NULL,
    createdAt DATETIME2 NOT NULL CONSTRAINT DF_Users_createdAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT UQ_Users_Login UNIQUE (login),
    CONSTRAINT UQ_Users_Email UNIQUE (email)
  );
END
GO

IF OBJECT_ID('dbo.UserMenus', 'U') IS NULL
BEGIN
  CREATE TABLE dbo.UserMenus (
    userId INT NOT NULL PRIMARY KEY,
    menuJson NVARCHAR(MAX) NOT NULL,
    updatedAt DATETIME2 NOT NULL CONSTRAINT DF_UserMenus_updatedAt DEFAULT SYSUTCDATETIME(),
    CONSTRAINT FK_UserMenus_Users FOREIGN KEY (userId) REFERENCES dbo.Users(id) ON DELETE CASCADE
  );
END
GO
